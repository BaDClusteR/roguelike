import { expect, it } from "vitest";
import { depot, depotContent } from "../content/depot";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import type { Point } from "../sim/core/geometry";
import { cellIndex, cellPoint, neighbors } from "../sim/core/grid";
import { createGame, loadGame } from "../sim/game";
import { itemsOnFloor } from "../sim/rules/items";
import { SMOKE_DURATION } from "../sim/rules/smoke";
import { decodeSave, encodeSave } from "../sim/save/codec";
import sightingFixture from "../sim/save/examples/v29.json?raw";
import { doorAt, tileAt } from "../sim/rules/terrain";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { buildStart } from "../sim/world/build-location";
import { MemoryTerminal } from "../ui/memory-terminal";
import { buildMinimap } from "../ui/minimap";
import { createFontSettings } from "../ui/font-settings";
import { createMainMenu } from "../ui/screens/menus";
import { createHelpScreen } from "../ui/screens/help-screen";
import { bindings } from "../ui/input/bindings";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { isColorId } from "../ui/theme";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);

function setupWorld(
  cols = 80,
  rows = 25,
  allowDevCommands = false,
  actors: readonly {
    id: number;
    templateId: "creature.settler" | "creature.bandit";
    position: Point;
  }[] = [],
  options?: Parameters<typeof createWorldScreen>[4],
) {
  const term = new MemoryTerminal(cols, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  const game = createGame({
    content: depotContent,
    seed: "world-screen",
    start: buildStart({ ...depot, actors }),
    allowDevCommands,
  });
  stack.push(createWorldScreen(stack, game, depotContent, text, options));
  return { term, game, stack };
}

it("uses the equipped body item's color for the courier and restores it on removal", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  const heroColor = () => {
    const cell = heroCell(term);
    return term.cellAt(cell.x, cell.y)?.fg;
  };
  expect(heroColor()).toBe("hero");
  for (const [templateId, color] of [
    ["item.jacket", "item"],
    ["item.vest", "metal"],
  ] as const) {
    expect(game.execute({ type: "dev.give", actor: 1, templateId, count: 1 }).ok).toBe(true);
    const item = game.state.location.entities[1]!.inventory!.items.find(
      (item) => item.templateId === templateId,
    )!;
    expect(game.execute({ type: "equip", actor: 1, item: item.id, slot: "body" }).ok).toBe(true);
    stack.requestRender();
    expect(heroColor()).toBe(color);
  }
  expect(game.execute({ type: "unequip", actor: 1, slot: "body" }).ok).toBe(true);
  stack.requestRender();
  expect(heroColor()).toBe("hero");
});

it("shows a facility switch's position on the map, under the pointer and in inspection", () => {
  const start = asciiStart([".......", ".@.....", "......."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  start.location.power = { work: false };
  start.location.entities[2] = {
    id: 2,
    object: "object.facilitySwitch",
    controls: { circuit: "work" },
    position: { x: 2, y: 1 },
  };
  const game = createGame({ content: depotContent, seed: "switch-inspection", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const hero = heroCell(term);
  const cell = { x: hero.x + 1, y: hero.y };
  expect(term.cellAt(cell.x, cell.y)).toMatchObject({ ch: "\\", fg: "metal" });
  stack.handle({ type: "pointer", kind: "move", cell });
  expect(term.toText()).toMatch(/РУБИЛЬНИК +выключен/u);
  expect(game.execute({ type: "interact", actor: 1, target: 2 }).ok).toBe(true);
  stack.requestRender();
  expect(term.cellAt(cell.x, cell.y)).toMatchObject({ ch: "/", fg: "tech" });
  expect(term.toText()).toMatch(/РУБИЛЬНИК +включён/u);
  stack.handle({ type: "inspect" });
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toMatch(/РУБИЛЬНИК +включён/u);
  expect(game.state.location.entities[1]?.position).toEqual({ x: 1, y: 1 });
});

it("logs fixtures, their current state and scenery when stepping onto their cells", () => {
  const start = asciiStart(["@/..."], {
    ".": { tile: 0 },
    "/": { tile: 8 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const controls = { circuit: "work" };
  start.location.power = { work: false };
  start.location.doors = { 1: { open: true, closedTile: 7, openTile: 8 } };
  start.location.entities[2] = {
    id: 2,
    position: { x: 2, y: 0 },
    object: "object.facilitySwitch",
    controls,
  };
  start.location.entities[3] = {
    id: 3,
    position: { x: 3, y: 0 },
    object: "object.facilityTank",
  };
  const game = createGame({ content: depotContent, seed: "walk-over-fixtures", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const expectSighting = (name: string, tone: string) => {
    const report = `Вы видите: ${name}.`;
    const { x, y } = findText(term, report);
    expect(term.cellAt(x + "Вы видите: ".length, y)?.fg).toBe(tone);
  };
  stack.handle({ type: "move", direction: "east" });
  expectSighting("открытая дверь", "warn");
  stack.handle({ type: "move", direction: "east" });
  expectSighting("рубильник (выкл.)", "warn");
  stack.handle({ type: "move", direction: "east" });
  expectSighting("бак", "text");
  expect(game.execute({ type: "interact", actor: 1, target: 2 }).ok).toBe(true);
  stack.handle({ type: "move", direction: "west" });
  expectSighting("рубильник (вкл.)", "warn");
});

it("distinguishes remains by body type, age and searchable items other than badges", () => {
  const start = asciiStart(["@......"], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const bodies = [
    ["creature.settler", false, "item.staffBadge", "†", "corpse"],
    ["creature.mutant", false, "item.bandage", "†", "corpseLoot"],
    ["creature.cat", false, undefined, ",", "corpse"],
    ["creature.rat", true, "item.bandage", ",", "skeletonLoot"],
    ["creature.cyborg", false, undefined, "&", "wreck"],
    ["creature.heavyCyborg", false, "item.bandage", "&", "wreckLoot"],
  ] as const;
  start.location.corpses = {};
  for (const [i, [templateId, old, item]] of bodies.entries()) {
    const position = { x: i + 1, y: 0 };
    start.location.corpses[i + 2] = { templateId, position, ...(old && { skeleton: true }) };
    if (item) {
      start.location.entities[i + 10] = {
        id: i + 10,
        position,
        templateId,
        object: "object.corpse",
        container: true,
        inventory: { items: [{ id: i + 20, count: 1, templateId: item }] },
      };
    }
  }
  const game = createGame({ content: depotContent, seed: "remains", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const hero = heroCell(term);
  for (const [i, [, , , ch, fg]] of bodies.entries()) {
    expect(term.cellAt(hero.x + i + 1, hero.y)).toMatchObject({ ch, fg });
  }
});

it("dims a skeleton immediately after the last item other than its badge is taken", () => {
  const start = asciiStart(["@."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const position = { x: 1, y: 0 };
  const templateId = "creature.labTechnician";
  start.location.corpses = { 2: { position, templateId, skeleton: true } };
  start.location.entities[3] = {
    id: 3,
    position,
    templateId,
    object: "object.staffRemains",
    container: true,
    inventory: {
      items: [
        { id: 4, count: 1, templateId: "item.staffBadge" },
        { id: 5, count: 1, templateId: "item.bandage" },
      ],
    },
  };
  const game = createGame({ content: depotContent, seed: "bones", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const hero = heroCell(term);
  const body = () => term.cellAt(hero.x + 1, hero.y);
  expect(body()).toMatchObject({ ch: "†", fg: "skeletonLoot" });
  expect(game.execute({ type: "interact", actor: 1, target: 2 }).ok).toBe(true);
  expect(
    game.execute({
      type: "transferItems",
      actor: 1,
      target: 3,
      buy: [{ item: 5, count: 1 }],
      sell: [],
    }).ok,
  ).toBe(true);
  expect(game.execute({ type: "endInteraction", actor: 1 }).ok).toBe(true);
  stack.requestRender();
  expect(body()).toMatchObject({ ch: "†", fg: "skeleton" });
});

it("takes a thing lying on remains before searching them with the universal action", () => {
  const start = asciiStart(["@"], {
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const position = { x: 0, y: 0 };
  const templateId = "creature.labTechnician";
  start.location.corpses = { 2: { position, templateId, skeleton: true } };
  start.location.entities[3] = {
    id: 3,
    position,
    templateId,
    object: "object.staffRemains",
    container: true,
    inventory: { items: [{ id: 4, count: 1, templateId: "item.bandage" }] },
  };
  start.location.entities[5] = {
    id: 5,
    position,
    item: { id: 5, templateId: "item.pipe", count: 1 },
  };
  const game = createGame({ content: depotContent, seed: "pipe-on-bones", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "interact" });
  expect(game.state.location.entities[5]?.position).toBeUndefined();
  expect(game.state.core.interaction).toBeUndefined();
  // Nothing lies on them now: the next press searches the remains.
  stack.handle({ type: "interact" });
  expect(game.state.core.interaction).toBeDefined();
});

it("reports whose remains the player steps on and whether they lie in a blood pool", () => {
  const start = asciiStart(["@..."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const dry = { x: 1, y: 0 };
  const wet = { x: 2, y: 0 };
  start.location.corpses = {
    2: { position: dry, templateId: "creature.settler" },
    3: { position: wet, templateId: "creature.cat" },
  };
  start.location.blood = {
    1: { color: "blood.red", amount: 3 },
    2: { color: "blood.red", amount: 4 },
  };
  start.location.entities[4] = {
    id: 4,
    position: wet,
    object: "object.staffRemains",
    container: true,
  };
  const game = createGame({ content: depotContent, seed: "corpse-sighting", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "move", direction: "east" });
  const expectSighting = (name: string, tone: "hostile" | "neutral", rest = "") => {
    const prefix = "Вы видите: ";
    const { x, y } = findText(term, `${prefix}останки ${name}${rest}.`);
    expect(term.cellAt(x, y)?.fg).toBe("text");
    expect(term.cellAt(x + prefix.length, y)?.fg).toBe("warn");
    expect(term.cellAt(x + prefix.length + "останки ".length, y)?.fg).toBe(tone);
  };
  expectSighting("поселенца", "neutral");
  stack.handle({ type: "move", direction: "east" });
  expectSighting("дикой кошки", "hostile", " в луже крови");
  expect(term.toText()).not.toContain("Вы видите: Останки сотрудника.");
});

it("shows only the current room name below the log", () => {
  const start = asciiStart([".......", ".@.....", "......."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const roomCell = cellIndex({ x: 1, y: 1 }, 7);
  const byCell = new Uint16Array(start.location.tiles.length);
  byCell[roomCell] = 1;
  start.location.facility = {
    id: "research",
    rooms: [{ id: 0, zone: "containment", role: "cells", cells: [roomCell], doors: [], score: 0 }],
    byCell,
    signs: {},
    lamps: {},
    revealed: {},
    spoken: {},
  };
  const game = createGame({ content: depotContent, seed: "room-hud", start });
  const term = new MemoryTerminal(100, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const label = "КАМЕРЫ СОДЕРЖАНИЯ";
  const hud = findText(term, label);
  expect(hud.x).toBe(4);
  expect(term.cellAt(hud.x, hud.y)).toMatchObject({ fg: "text", bg: "hudLine" });
  expect(term.toText()).not.toContain("Вдоль стен");
  const hero = heroCell(term);
  stack.handle({ type: "pointer", kind: "move", cell: hero });
  expect(findText(term, label)).toEqual(hud);
  expect(term.toText().split("\n")[term.rows - 4]).not.toContain("Курьер");
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).not.toContain(label);
});

it("marks power changes on both maps until the player sees the device or restores its remembered state", () => {
  const row = "#@...#....+.....#...#";
  const wall = "#".repeat(row.length);
  const start = asciiStart([wall, row, wall], {
    ".": { tile: 0 },
    "#": { tile: 1 },
    "+": { tile: 7 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const door = { x: 10, y: 1 };
  const terminal = { x: 13, y: 1 };
  const unknown = { x: 18, y: 1 };
  const circuit = { circuit: "work" };
  const index = (point: Point) => cellIndex(point, start.location.width);
  start.location.power = { work: false };
  start.location.doors = {
    [index(door)]: { open: false, closedTile: 7, openTile: 8, powered: circuit },
  };
  start.location.entities[2] = {
    id: 2,
    position: { x: 2, y: 1 },
    object: "object.facilitySwitch",
    controls: circuit,
  };
  start.location.entities[3] = {
    id: 3,
    position: terminal,
    terminal: "terminal.warehouse",
    powered: circuit,
  };
  start.location.entities[4] = {
    id: 4,
    position: unknown,
    terminal: "terminal.warehouse",
    powered: circuit,
  };

  const create = (seed: string) =>
    createGame({
      content: depotContent,
      seed,
      start: structuredClone(start),
      allowDevCommands: true,
    });
  const seed = "power-memory";
  const game = create(seed);
  const commands: Command[] = [];
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const act = (command: Command) => {
    commands.push(command);
    expect(game.execute(command).ok).toBe(true);
    stack.requestRender();
  };
  const observe = () => act({ type: "dev.teleport", actor: 1, to: { x: 12, y: 1 } });
  const retreat = () => act({ type: "dev.teleport", actor: 1, to: { x: 1, y: 1 } });
  const toggle = () => act({ type: "interact", actor: 1, target: 2 });
  const checkMaps = (change: boolean | undefined, rememberedOn = false) => {
    const hero = heroCell(term);
    const mini = buildMinimap(game.state, depotContent, 42, 3);
    for (const [point, glyph, ordinary] of [
      [door, "+", "door"],
      [terminal, "¤", "metal"],
    ] as const) {
      const { x, y } = hero;
      const color = change === undefined ? undefined : change ? "ok" : "warn";
      expect(term.cellAt(x + point.x - 1, y)).toMatchObject({ ch: glyph, fg: color ?? "memory" });
      expect(mini.pixels[index(point)]).toMatchObject({
        color: color ?? (rememberedOn ? ordinary : "powerOff"),
        circuit: "work",
        powerChange: change,
      });
    }
    expect(mini.pixels[index(unknown)]).toBeUndefined();
  };
  observe();
  expect(game.isVisible(terminal)).toBe(true);
  const besideDevices = heroCell(term);
  expect(term.cellAt(besideDevices.x - 2, besideDevices.y)).toMatchObject({
    ch: "+",
    fg: "powerOff",
  });
  expect(term.cellAt(besideDevices.x + 1, besideDevices.y)).toMatchObject({
    ch: "¤",
    fg: "powerOff",
  });
  retreat();
  expect(game.isVisible(terminal)).toBe(false);
  toggle();
  checkMaps(true);
  expect(
    term.cellAt(findText(term, "Питание включено").x, findText(term, "Питание включено").y)?.fg,
  ).toBe("ok");
  const hero = heroCell(term);
  stack.handle({ type: "pointer", kind: "move", cell: { x: hero.x + terminal.x - 1, y: hero.y } });
  expect(term.toText()).toContain("рабочий блок · питание включилось");
  toggle();
  checkMaps(undefined);
  toggle();
  observe();
  expect(game.state.location.rememberedPower?.[index(terminal)]?.on).toBe(true);
  expect(term.cellAt(besideDevices.x - 2, besideDevices.y)?.fg).toBe("tech");
  expect(term.cellAt(besideDevices.x + 1, besideDevices.y)?.fg).toBe("terminalLight");
  retreat();
  checkMaps(undefined, true);
  toggle();
  checkMaps(false);
  const log = findText(term, "Питание выключено");
  expect(term.cellAt(log.x, log.y)?.fg).toBe("warn");
  expect(replayScenario(create, { version: 1, seed, commands }).hash).toBe(stateHash(game.state));
});

it("enters a new location with Enter and opens or closes its door", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const game = createDepotGame("world-ui", { allowDevCommands: true });
  stack.push(createWorldScreen(stack, game, depotContent, text));
  expect(game.execute({ type: "dev.killGroup", actor: 1, scope: "all" }).ok).toBe(true);
  for (let step = 0; step < 9; step += 1) {
    stack.handle({ type: "move", direction: "west" });
  }
  expect(term.toText()).toContain("Enter / E — перейти");
  stack.handle({ type: "confirm" });
  expect(term.toText().split("\n")[0]).toContain("ПОСЕЛЕНИЕ");
  expect(term.toText()).toContain("Вы вошли в локацию");
  expect(game.state.location.id).toBe("location.settlement");
  const before = { x: 16, y: 10 };
  const door = { x: 17, y: 10 };
  expect(game.execute({ type: "dev.teleport", actor: 1, to: before }).ok).toBe(true);
  stack.requestRender();
  const cell = heroCell(term);
  expect(term.cellAt(cell.x + 1, cell.y)?.ch).toBe("+");
  stack.handle({ type: "move", direction: "east" });
  expect(game.state.location.entities[1]?.position).toEqual(before);
  expect(term.cellAt(cell.x + 1, cell.y)?.ch).toBe("/");
  stack.handle({ type: "aimDoor" });
  expect(doorAt(game.state.location, door)?.open).toBe(false);
  expect(term.toText()).not.toContain("Укажите направление к двери.");
  expect(term.cellAt(cell.x + 1, cell.y)?.ch).toBe("+");
});

it("opens a single closed door next to the hero with the universal action", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const position = { x: 13, y: 10 };
  const east = { x: 14, y: 10 };
  const doors = [{ ...depot.doors![0]!, position: east, open: false }];
  const start = buildStart({
    ...depot,
    player: { ...depot.player, position },
    actors: [],
    doors,
    floorItems: [],
  });
  const game = createGame({ content: depotContent, seed: "door-open", start });
  stack.push(createWorldScreen(stack, game, depotContent, text));
  expect(doorAt(game.state.location, east)?.open).toBe(false);
  stack.handle({ type: "interact" });
  expect(term.toText()).not.toContain("Укажите направление");
  expect(doorAt(game.state.location, east)?.open).toBe(true);
  // The same key closes it again.
  stack.handle({ type: "interact" });
  expect(doorAt(game.state.location, east)?.open).toBe(false);
});

it("asks for a direction when the universal action has several targets, and Space acts underfoot", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const position = { x: 13, y: 10 };
  const north = { x: 13, y: 9 };
  const east = { x: 14, y: 10 };
  const doors = [north, east].map((position) => ({ ...depot.doors![0]!, position }));
  const start = buildStart({ ...depot, player: { ...depot.player, position }, actors: [], doors });
  const game = createGame({ content: depotContent, seed: "door-interaction", start });
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const floor = () => itemsOnFloor(game.state.location, position);
  expect(floor()).toHaveLength(1);
  // Two open doors and a thing underfoot: the hero asks where.
  stack.handle({ type: "interact" });
  expect(term.toText()).toContain("Пробел — здесь");
  expect(game.state.core.time).toBe(0);
  // Nothing to the south: the question stays, the hero stays.
  stack.handle({ type: "move", direction: "south" });
  expect(term.toText()).toContain("Пробел — здесь");
  expect(game.state.location.entities[1]?.position).toEqual(position);
  stack.handle({ type: "move", direction: "north" });
  expect(doorAt(game.state.location, north)?.open).toBe(false);
  expect(doorAt(game.state.location, east)?.open).toBe(true);
  expect(floor()).toHaveLength(1);
  stack.handle({ type: "interact" });
  expect(term.toText()).toContain("Пробел — здесь");
  stack.handle({ type: "wait" });
  expect(floor()).toHaveLength(0);
  expect(doorAt(game.state.location, east)?.open).toBe(true);
  // The closed door opens with the same key, so there are still two of them.
  stack.handle({ type: "interact" });
  expect(term.toText()).toContain("Укажите направление к объекту.");
  stack.handle({ type: "move", direction: "east" });
  expect(doorAt(game.state.location, east)?.open).toBe(false);
  stack.handle({ type: "interact" });
  stack.handle({ type: "move", direction: "north" });
  expect(doorAt(game.state.location, north)?.open).toBe(true);
  stack.handle({ type: "aimDoor" });
  expect(term.toText()).toContain("Укажите направление к двери.");
  stack.handle({ type: "move", direction: "east" });
  expect(doorAt(game.state.location, east)?.open).toBe(true);
});

it("asks between the exit underfoot and an adjacent door, and Space takes the exit", () => {
  const snapshot = createDepotGame("exit-priority").snapshot();
  const map = snapshot.locations[0]!;
  const position = { x: 3, y: 10 };
  const nearby = { x: 4, y: 10 };
  const door = depot.doors![0]!;
  const doorIndex = cellIndex(nearby, map.width);
  (map.doors ??= {})[doorIndex] = {
    open: true,
    openTile: door.openTile,
    closedTile: door.closedTile,
  };
  map.tiles[doorIndex] = door.openTile;
  const id = snapshot.core.nextId++;
  map.entities[id] = { id, position, item: { id, templateId: "item.stimulant", count: 1 } };
  map.entities[1]!.position = position;
  const game = loadGame(snapshot, depotContent);
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "interact" });
  expect(term.toText()).toContain("Пробел — здесь");
  stack.handle({ type: "wait" });
  expect(game.state.location.id).toBe("location.settlement");
  expect(game.locations.get(map.id)?.doors?.[doorIndex]?.open).toBe(true);
  expect(game.locations.get(map.id)?.entities[id]?.item).toBeDefined();
});

it("reads a PDA, announces a pile and opens it with the universal action", () => {
  const start = asciiStart(["@..", "..."], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
  });
  const position = { x: 0, y: 0 };
  const pile = { x: 1, y: 0 };
  const document = { id: "test-pda", template: "incidentPda" };
  start.location.entities[2] = {
    id: 2,
    position,
    item: { id: 2, templateId: "item.dutyPda", count: 1, readable: document },
  };
  start.location.entities[3] = {
    id: 3,
    position: pile,
    item: { id: 3, templateId: "item.ammo", count: 1 },
  };
  start.location.entities[4] = {
    id: 4,
    position: { x: 0, y: 1 },
    object: "object.facilityConsole",
  };
  start.location.entities[5] = {
    id: 5,
    position: pile,
    item: { id: 5, templateId: "item.pipe", count: 1 },
  };
  const game = createGame({ content: depotContent, seed: "pda-underfoot", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  // A console beside is only furniture: the PDA underfoot is read at once.
  stack.handle({ type: "interact" });
  const issued = game.state.location.entities[2]!.item!.readable;
  expect(issued).toMatchObject({
    ...document,
    device: { charge: expect.any(Number), inventoryNumber: expect.any(Number) },
  });
  expect(game.state.core.interaction).toEqual({ kind: "readable", document: issued });
  expect(term.toText()).toContain("КПК");
  expect(game.state.core.time).toBe(0);
  expect(itemsOnFloor(game.state.location, position)).toHaveLength(1);
  stack.handle({ type: "cancel" });
  stack.handle({ type: "move", direction: "east" });
  // Two kinds of things are named, a heap is only for more.
  expect(term.toText()).toContain("Вы видите: обломок трубы и патрон.");
  stack.handle({ type: "interact" });
  expect(game.state.core.interaction).toMatchObject({ kind: "transfer", npcId: 5, pile: true });
  expect(term.toText()).toContain("› Обломок трубы");
  stack.handle({ type: "panCamera", direction: "south" });
  expect(term.toText()).toContain("› Патрон");
  stack.handle({ type: "panCamera", direction: "north" });
  expect(term.toText()).toContain("› Обломок трубы");
});

it("logs repeated bumps into one wall only once until the player tries another cell", () => {
  const start = asciiStart(["###", "#@.", "###"], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
    "#": { tile: 1 },
  });
  const game = createGame({ content: depotContent, seed: "wall-bump", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  // Each new bump is a line of its own while folding is switched off.
  const count = () => term.toText().split("Там преграда.").length - 1;
  expect(term.toText()).not.toContain("Там преграда.");
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "move", direction: "north", repeat: true });
  stack.handle({ type: "move", direction: "north" });
  expect(count()).toBe(1);
  stack.handle({ type: "move", direction: "south" });
  expect(count()).toBe(2);
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "move", direction: "southWest" });
  expect(count()).toBe(3);
});

it("renders an empty inventory", () => {
  const { term, game, stack } = setupWorld();
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot("colors");
  stack.handle({ type: "dropItem" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "cancel" });
  expect(game.state.core.time).toBe(0);
  expect(term.toText()).toContain("32/32");
});

it("frames the world with empty side margins, timestamps journal entries, and hides the frame under opaque overlays", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  expect(term.cellAt(0, 0)).toMatchObject({ ch: " ", bg: "hudBody" });
  const title = findText(term, "СТАРЫЙ СКЛАД");
  expect(title.y).toBe(0);
  expect(term.cellAt(title.x, title.y)?.fg).toBe("hero");
  expect(game.execute({ type: "dev.advanceTime", actor: 1, ticks: 366_100 }).ok).toBe(true);
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Вы видите: стимулятор.");
  const clock = findText(term, "20 июля, 04:29");
  expect(clock.y).toBe(term.rows - 2);
  expect(term.cellAt(clock.x, clock.y)?.fg).toBe("dim");
  for (let y = 5; y < term.rows - 4; y += 1) {
    expect(term.cellAt(1, y)).toBeUndefined();
    expect(term.cellAt(term.cols - 2, y)).toBeUndefined();
  }
  expect(term.cellAt(2, 1)?.bg).toBe("hudGlass");
  expect(term.cellAt(2, term.rows - 2)?.bg).toBe("hudGlass");
  stack.handle({ type: "openLog" });
  expect(term.toText()).toContain("04:29  ◆ Вы видите: стимулятор.");
  stack.handle({ type: "cancel" });
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toContain("ОПИСЬ ГРУЗА");
  expect(term.toText()).not.toContain("СТАРЫЙ СКЛАД");
});

it("shows hostile health on the card and leaves the lower line clear", () => {
  const actors = [{ id: 4, templateId: "creature.bandit", position: { x: 14, y: 10 } }] as const;
  const normal = setupWorld(80, 25, true, actors);
  const debug = setupWorld(80, 25, true, actors, { dev: true });
  for (const { term, game, stack } of [normal, debug]) {
    const hero = heroCell(term);
    stack.handle({ type: "pointer", kind: "move", cell: { x: hero.x + 2, y: hero.y } });
    for (const [hp, condition] of [
      [16, "здоров"],
      [12, "слегка ранен"],
      [8, "ранен"],
      [4, "тяжело ранен"],
      [3, "еле дышит"],
    ] as const) {
      expect(game.execute({ type: "dev.setHealth", actor: 1, target: 4, hp }).ok).toBe(true);
      stack.requestRender();
      expect(term.toText()).toContain("УГРОЗА");
      expect(term.toText()).toContain(condition);
      expect(term.toText().split("\n")[term.rows - 4]).toMatch(/^\s*$/u);
      expect(term.toText()).not.toContain("[14, 10]");
    }
  }
});

it("toggles player and map cursor coordinates only in dev mode without spending a turn", () => {
  for (const dev of [false, true]) {
    const { term, stack, game } = setupWorld(80, 25, true, [], { dev });
    const hero = heroCell(term);
    const cursor = { x: hero.x + 2, y: hero.y };
    stack.handle({ type: "pointer", kind: "move", cell: cursor });
    stack.handle({ type: "devCoordinates" });
    if (!dev) {
      expect(term.toText()).not.toContain("Курсор");
      continue;
    }
    expect(term.toText()).toMatch(/Игрок\s+\[12, 10\]/u);
    expect(term.toText()).toMatch(/Курсор\s+\[14, 10\]/u);
    stack.handle({ type: "pointer", kind: "move", cell: { x: 2, y: 1 } });
    expect(term.toText()).toMatch(/Курсор\s+—/u);
    stack.handle({ type: "inspect" });
    stack.handle({ type: "move", direction: "east" });
    expect(term.toText()).toMatch(/Курсор\s+\[13, 10\]/u);
    stack.handle({ type: "pointer", kind: "move", cell: cursor });
    stack.handle({ type: "pointer", kind: "leave" });
    expect(term.toText()).toMatch(/Курсор\s+—/u);
    stack.handle({ type: "devCoordinates" });
    expect(term.toText()).not.toContain("Курсор");
    expect(game.state.core.time).toBe(0);
  }
});

it("renders Psi and the effects summary with zero, three and overflowing entries", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  const status = () => term.toText().split("\n").slice(-3, -1).join("\n");
  expect(status()).toContain("ПСИ");
  expect(status()).toMatchSnapshot("empty");
  for (const effectId of ["effect.poison", "effect.haste", "effect.focus"] as const) {
    expect(game.execute({ type: "dev.effect", actor: 1, effectId }).ok).toBe(true);
  }
  stack.requestRender();
  expect(status()).toContain("…");
  term.resize(100, 25);
  expect(status()).toContain("Сосредоточение 6 с");
  expect(status()).toMatchSnapshot("three effects");
  term.resize(80, 25);
  expect(
    game.execute({ type: "dev.effect", actor: 1, effectId: "effect.fatigue", duration: 9999 }).ok,
  ).toBe(true);
  stack.requestRender();
  expect(status()).toContain("…");
  expect(status()).toMatchSnapshot("overflow");
  const before = game.state.core.time;
  stack.handle({ type: "wait" });
  expect(game.state.core.time).toBeGreaterThan(before);
});

it("uses a consumable from the inventory and casts both Psi abilities from their menu", () => {
  const { term, game, stack } = setupWorld(80, 25, true, [
    { id: 6, templateId: "creature.settler", position: { x: 15, y: 10 } },
  ]);
  expect(game.execute({ type: "dev.setHealth", actor: 1, target: 1, hp: 28 }).ok).toBe(true);
  expect(game.execute({ type: "dev.give", actor: 1, templateId: "item.medkit", count: 1 }).ok).toBe(
    true,
  );
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toContain("Enter — применить");
  stack.handle({ type: "confirm" });
  expect(game.state.location.entities[1]?.inventory?.items).toEqual([]);
  expect(game.state.location.entities[1]?.health?.hp).toBe(32);
  stack.handle({ type: "cancel" });
  stack.handle({ type: "openPsi" });
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Сосредоточение 5 с");
  expect(game.state.location.entities[1]?.psi?.points).toBe(16);
  stack.handle({ type: "openPsi" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Толчок · клетка");
  stack.handle({ type: "confirm" });
  expect(game.state.location.entities[1]?.psi?.points).toBe(10);
  expect(term.toText()).toContain("Вы применили «Толчок».");
});

it("aims Psi at a floor cell from the ability menu", () => {
  const { term, game, stack } = setupWorld();
  const hero = heroCell(term);
  stack.handle({ type: "openPsi" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "pointer", kind: "click", cell: { x: hero.x + 2, y: hero.y } });
  expect(term.toText()).toContain("Толчок · клетка (14, 10)");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Вы применили «Толчок».");
  expect(game.state.location.entities[1]?.psi?.points).toBe(14);
});

it("puts the light out while an ability is picked and shows what it reaches", () => {
  let paint: ((progress: number | undefined) => void) | undefined;
  const { term, game, stack } = setupWorld(80, 25, true, [], {
    animatePsi(_milliseconds, frame) {
      paint = frame;
      return () => {};
    },
  });
  const hero = heroCell(term);
  const { x, y } = game.state.location.entities[1]!.position!;
  const spawn = { type: "dev.spawn", actor: 1, templateId: "creature.rat" } as const;
  expect(game.execute({ ...spawn, at: { x: x + 1, y: y + 2 } }).ok).toBe(true);
  stack.requestRender();
  const shades = (dx: number) =>
    (term.cellAt(hero.x + dx, hero.y)?.layers ?? []).map(({ color }) => color);
  const waved = () =>
    Array.from({ length: 11 * 7 }, (_, at) =>
      term.cellAt(hero.x - 5 + (at % 11), hero.y - 3 + Math.floor(at / 11)),
    ).some((cell) => cell?.layers?.some(({ color }) => color === "psi"));
  expect(shades(3)).not.toContain("psiDim");
  stack.handle({ type: "openPsi" });
  // A push goes five cells: they breathe on the floor, and the rat stands in brackets.
  expect(term.toText()).toContain("до 5 клеток");
  expect(term.toText()).toContain("20 → 14");
  expect(shades(4)).toContain("psiDim");
  expect(shades(-6)).not.toContain("psiDim");
  expect(shades(-6)).toContain("background");
  expect(
    term
      .toText()
      .split("\n")
      [hero.y + 2]!.slice(hero.x + 1, hero.x + 3),
  ).toBe("r›");
  expect(term.toText()).toMatchSnapshot();
  // Focus stays with the Courier: nothing lies on the floor.
  stack.handle({ type: "move", direction: "south" });
  expect(term.toText()).toContain("на себя");
  expect(shades(4)).not.toContain("psiDim");
  expect(shades(0)).toContain("psiDim");
  stack.handle({ type: "cancel" });
  expect(shades(-6)).not.toContain("background");
  expect(paint).toBeUndefined();
  stack.handle({ type: "openPsi" });
  stack.handle({ type: "confirm" });
  // The reach stays on the floor while the target is picked.
  expect(shades(4)).toContain("psiDim");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Вы применили «Толчок».");
  expect(shades(-6)).not.toContain("background");
  // The wave leaves the Courier and dies away by itself.
  paint?.(0.3);
  expect(waved()).toBe(true);
  paint?.(undefined);
  expect(waved()).toBe(false);
});

it("picks up the launcher and breaches the thin wall by aiming directly at it", () => {
  let wave: ((progress: number | undefined) => void) | undefined;
  const { term, game, stack } = setupWorld(80, 25, true, [], {
    animateBlast(paint) {
      wave = paint;
    },
  });
  const teleport = (x: number, y: number) =>
    expect(game.execute({ type: "dev.teleport", actor: 1, to: { x, y } }).ok).toBe(true);
  teleport(12, 6);
  stack.requestRender();
  stack.handle({ type: "pickUp" });
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toContain("Ракетница");
  stack.handle({ type: "confirm" });
  stack.handle({ type: "cancel" });

  teleport(19, 9);
  stack.requestRender();
  expect(term.toText()).toContain("Ракетница 1/1");
  const hero = heroCell(term);
  const wall = { x: 26, y: 9 };
  const door = { x: 26, y: 10 };
  const behind = { x: 27, y: 9 };
  expect(game.isVisible(behind)).toBe(false);
  expect(doorAt(game.state.location, door)?.open).toBe(true);
  stack.handle({ type: "aimShot" });
  stack.handle({ type: "pointer", kind: "click", cell: { x: hero.x + 7, y: hero.y } });
  expect(term.toText()).toContain("Тонкая перегородка · взрыв 3 кл.");
  stack.handle({ type: "confirm" });
  expect(term.toText()).not.toContain("Взрыв.");
  expect(term.toText()).toContain("Ракетница 0/1");
  expect(tileAt(depotContent, game.state.location, wall)).toMatchObject({
    id: "tile.debris",
    passable: true,
  });
  expect(game.isVisible(behind)).toBe(false);
  expect(doorAt(game.state.location, door)).toBeUndefined();
  expect(wave).toBeDefined();
  const time = game.state.core.time;
  stack.handle({ type: "move", direction: "east" });
  expect(game.state.core.time).toBe(time);
  wave?.(0.12);
  expect(term.cellAt(hero.x + 7, hero.y)?.ch).not.toMatch(/[:*]/u);
  wave?.(0.23);
  expect(term.cellAt(hero.x + 7, hero.y)).toMatchObject({
    ch: expect.stringMatching(/[█▓]/u),
    fg: "hero",
  });
  expect(term.cellAt(hero.x + 7, hero.y - 1)?.ch).toMatch(/[║╚╠]/u);
  wave?.(0.36);
  // The front has moved on: the center burns lower and redder.
  expect(["fireLight", "routeOrange", "routeEmber"]).toContain(term.cellAt(hero.x + 7, hero.y)?.fg);
  expect(term.cellAt(hero.x + 6, hero.y)?.haze).toBeUndefined();
  wave?.(undefined);
  expect(term.toText()).toContain("Взрыв.");
  expect(term.toText()).not.toContain("Преград разрушено");
  const center = { x: hero.x + 7, y: hero.y };
  const blastCell = () => term.cellAt(center.x, center.y);
  expect(blastCell()).toMatchObject({ ch: ":", fg: "memory" });
  expect(game.execute({ type: "dev.advanceTime", actor: 1, ticks: SMOKE_DURATION / 2 }).ok).toBe(
    true,
  );
  stack.requestRender();
  expect(blastCell()).toMatchObject({
    ch: ":",
    fg: "soot",
    bg: "background",
    haze: { color: "smoke", opacity: expect.any(Number) },
  });
  stack.handle({ type: "pointer", kind: "move", cell: center });
  expect(term.toText()).toMatch(/Обломки[\s\S]*дым/u);
  expect(term.toText()).not.toContain("в копоти");
  expect(game.execute({ type: "dev.advanceTime", actor: 1, ticks: SMOKE_DURATION / 2 }).ok).toBe(
    true,
  );
  stack.requestRender();
  expect(term.toText()).toMatch(/Обломки[\s\S]*в копоти/u);
  expect(blastCell()?.haze).toBeUndefined();
  expect(game.isVisible(behind)).toBe(true);
});

function armedDepot(position: Point) {
  const start = buildStart({ ...depot, player: { ...depot.player, position }, actors: [] });
  const hero = start.location.entities[1]!;
  hero.inventory = {
    items: [
      { id: 100, templateId: "item.rocketLauncher", count: 1, loaded: 1 },
      { id: 101, templateId: "item.rocket", count: 1 },
    ],
  };
  hero.equipment = { hand: 100 };
  return createGame({ content: depotContent, start, seed: "depot-breach" });
}

it("sets off the two floor rockets in sequence and reveals the secret cache when smoke clears", () => {
  const game = armedDepot({ x: 23, y: 15 });
  const wall = { x: 23, y: 19 };
  const cache = { x: 23, y: 26 };
  expect(game.isVisible(cache)).toBe(false);
  const result = game.execute({ type: "fire", actor: 1, target: wall });
  expect(
    result.ok &&
      result.events.flatMap((event) => (event.type === "explosion" ? [event.center] : [])),
  ).toEqual([wall, { x: 22, y: 20 }, { x: 24, y: 22 }]);
  expect(tileAt(depotContent, game.state.location, wall)?.passable).toBe(true);
  expect(game.isVisible(cache)).toBe(false);
  for (let i = 0; i < SMOKE_DURATION / 100; i += 1) {
    expect(game.execute({ type: "wait", actor: 1 }).ok).toBe(true);
  }
  expect(game.isVisible(cache)).toBe(true);
  expect(itemsOnFloor(game.state.location, cache).map(({ templateId }) => templateId)).toEqual([
    "item.medkit",
  ]);
});

it("reveals a destructible hash tile behind the breached wall", () => {
  const game = armedDepot({ x: 12, y: 6 });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const hero = heroCell(term);
  const wall = { x: 12, y: 2 };
  const solid = { x: 12, y: 0 };
  const visible = () => term.cellAt(hero.x, hero.y - 6)?.ch;
  expect(visible()).toBeUndefined();
  expect(game.execute({ type: "fire", actor: 1, target: wall }).ok).toBe(true);
  for (let i = 0; i < SMOKE_DURATION / 100; i += 1) {
    expect(game.execute({ type: "wait", actor: 1 }).ok).toBe(true);
  }
  stack.requestRender();
  expect(visible()).toBe("#");
  expect(term.cellAt(hero.x, hero.y - 6)).toMatchObject({ fg: "soot", bg: "background" });
  expect(game.execute({ type: "reload", actor: 1 }).ok).toBe(true);
  expect(game.execute({ type: "reload", actor: 1 }).ok).toBe(true);
  expect(game.execute({ type: "fire", actor: 1, target: solid }).ok).toBe(true);
  for (let i = 0; i < SMOKE_DURATION / 100; i += 1) {
    expect(game.execute({ type: "wait", actor: 1 }).ok).toBe(true);
  }
  stack.requestRender();
  expect(visible()).toBe(":");
});

it("keeps the blood pool under loot and highlights small tracks with a red glyph", () => {
  const { term, game, stack } = setupWorld(80, 25, true, [
    { id: 6, templateId: "creature.bandit", position: { x: 15, y: 10 } },
  ]);
  const hero = heroCell(term);
  const body = { x: hero.x + 3, y: hero.y };
  expect(game.execute({ type: "dev.killGroup", actor: 1, scope: "all" }).ok).toBe(true);
  expect(game.execute({ type: "dev.advanceTime", actor: 1, ticks: 300 }).ok).toBe(true);
  stack.handle({ type: "pointer", kind: "move", cell: body });
  expect(term.cellAt(body.x, body.y)).toMatchObject({ ch: "|", fg: "metal", bg: "bloodPool" });
  expect(term.toText()).toMatch(/ОСТАНКИ[\s\S]*Бандит/u);
  expect(term.toText()).not.toContain("в луже крови");
  expect(game.execute({ type: "dev.teleport", actor: 1, to: { x: 20, y: 10 } }).ok).toBe(true);
  expect(game.execute({ type: "dev.setHealth", actor: 1, target: 1, hp: 8 }).ok).toBe(true);
  stack.requestRender();
  const wound = heroCell(term);
  stack.handle({ type: "move", direction: "east" });
  expect(term.cellAt(wound.x, wound.y)).toMatchObject({ ch: ".", fg: "danger", bg: "background" });
  stack.handle({ type: "pointer", kind: "move", cell: wound });
  expect(term.toText()).not.toMatch(/капля крови/iu);
  stack.handle({ type: "inspect" });
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toContain("Капля крови");
});

it("keeps poison and bleeding static, and pulses the red tint only at critical health", () => {
  let pulse: ((value: number | undefined) => void) | undefined;
  let stopped = 0;
  const { term, game, stack } = setupWorld(80, 25, true, [], {
    animateCritical(paint) {
      pulse = paint;
      return () => {
        stopped += 1;
      };
    },
  });
  const hero = heroCell(term);
  const layers = () => term.cellAt(hero.x, hero.y)?.layers;
  const run = (command: Command) => {
    expect(game.execute(command).ok).toBe(true);
    stack.requestRender();
  };
  run({ type: "dev.effect", actor: 1, effectId: "effect.poison" });
  run({ type: "dev.bleed", actor: 1, duration: 600 });
  expect(layers()).toEqual([
    { color: "poisonTint", opacity: 0.11 },
    { color: "bleedingTint", opacity: 0.08 },
  ]);
  expect(term.cellAt(0, 0)?.layers?.some(({ color }) => /poison|bleeding/u.test(color))).toBe(
    false,
  );
  expect(pulse).toBeUndefined();
  run({ type: "dev.removeEffect", actor: 1, effectId: "all" });
  expect(layers()).toBeUndefined();
  run({ type: "dev.setHealth", actor: 1, target: 1, hp: 6 });
  const lowHealth = layers()?.[0]?.opacity ?? 0;
  expect(lowHealth).toBeGreaterThan(0);
  expect(pulse).toBeUndefined();
  run({ type: "dev.setHealth", actor: 1, target: 1, hp: 2 });
  expect(pulse).toBeDefined();
  const critical = layers()?.[0]?.opacity ?? 0;
  expect(critical).toBeGreaterThan(lowHealth);
  pulse?.(0.5);
  expect(layers()?.[0]?.opacity).toBeGreaterThan(critical);
  run({ type: "dev.setHealth", actor: 1, target: 1, hp: 32 });
  expect(stopped).toBe(1);
  expect(layers()).toBeUndefined();
});

it("replays progression, a breach and the spread of blood and loot around a corpse", () => {
  const factory = (seed: string) => {
    const start = asciiStart(
      ["........", ".@.*.N..", "........"],
      {
        ".": { tile: 0 },
        "*": { tile: 4 },
        "@": { tile: 0, player: true, creature: "creature.courier" },
        N: { tile: 0, creature: "creature.bandit" },
      },
      "location.depot",
    );
    const hero = start.location.entities[1]!;
    hero.inventory = {
      items: [{ id: 20, templateId: "item.rocketLauncher", count: 1, loaded: 1 }],
    };
    hero.equipment = { hand: 20 };
    return createGame({ content: depotContent, seed, start, allowDevCommands: true });
  };
  const recording = recordGame(factory("blood-and-breach"));
  const commands: Command[] = [
    { type: "dev.killGroup", actor: 1, scope: "all" },
    { type: "dev.giveXp", actor: 1, amount: 130 },
    { type: "spendSkillPoint", actor: 1, attribute: "strength" },
    { type: "dev.setLevel", actor: 1, level: 4 },
    { type: "fire", actor: 1, target: { x: 3, y: 1 } },
    { type: "dev.setHealth", actor: 1, target: 1, hp: 8 },
    { type: "move", actor: 1, direction: "east" },
    { type: "dev.advanceTime", actor: 1, ticks: 700 },
    { type: "dev.bleed", actor: 1, duration: 300 },
    { type: "dev.removeEffect", actor: 1, effectId: "bleed" },
  ];
  const results = commands.map((command) => recording.game.execute(command));
  expect(results.every(({ ok }) => ok)).toBe(true);
  const state = recording.game.state;
  expect(state.location.tiles[11]).toBe(5);
  expect(state.location.corpses?.[2]).toBeUndefined();
  expect(state.location.entities[1]?.progression).toMatchObject({
    xp: 250,
    allocation: ["strength"],
  });
  expect(state.location.blood?.[8]).toMatchObject({ amount: 1 });
  expect(Object.keys(state.location.blood ?? {}).length).toBeGreaterThan(1);
  expect(state.location.soot?.[11]).toBe(true);
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay?.commands).toEqual(commands);
  expect(replayScenario(factory, replay!)).toEqual({ state, hash: stateHash(state) });
});

it("draws loot on a blocked-in corpse and stains the glyph as well as the puddle background", () => {
  const start = asciiStart(
    [".###", ".@b#", ".###"],
    {
      ".": { tile: 0 },
      "#": { tile: 1 },
      "@": { tile: 0, player: true, creature: "creature.courier" },
      b: { tile: 0, creature: "creature.bandit" },
    },
    "location.depot",
  );
  start.location.blood = { [cellIndex({ x: 0, y: 1 }, 4)]: { color: "blood.red", amount: 4 } };
  const game = createGame({
    content: depotContent,
    start,
    seed: "blocked-corpse",
    allowDevCommands: true,
  });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  expect(game.execute({ type: "dev.killGroup", actor: 1, scope: "all" }).ok).toBe(true);
  stack.requestRender();
  const hero = heroCell(term);
  expect(term.cellAt(hero.x + 1, hero.y)).toMatchObject({ ch: "/", fg: "item" });
  expect(term.cellAt(hero.x + 1, hero.y)?.struck).toBeUndefined();
  expect(term.cellAt(hero.x - 1, hero.y)).toMatchObject({ ch: ".", fg: "danger", bg: "bloodPool" });
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "pickUp" });
  stack.handle({ type: "move", direction: "west" });
  expect(term.cellAt(hero.x + 1, hero.y)).toMatchObject({ ch: "†", fg: "corpse" });
  expect(term.cellAt(hero.x + 1, hero.y)?.struck).toBeUndefined();
  stack.handle({ type: "interact" });
  const interaction = game.state.core.interaction;
  expect(interaction?.kind).toBe("transfer");
  expect(term.toText()).toContain("ОБЫСК · ОСТАНКИ");
  expect(term.toText()).toContain("Пусто");
  expect(decodeSave(encodeSave("corpse", game.snapshot()), depotContent).ok).toBe(true);
  stack.handle({ type: "cancel" });
  stack.handle({ type: "interact" });
  expect(game.state.core.interaction).toEqual(interaction);
});

it("scrolls to a selected item without changing game time", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  expect(game.execute({ type: "dev.give", actor: 1, templateId: "item.knife", count: 22 }).ok).toBe(
    true,
  );
  expect(game.execute({ type: "dev.give", actor: 1, templateId: "item.jacket", count: 1 }).ok).toBe(
    true,
  );
  stack.handle({ type: "openInventory" });
  for (let row = 0; row < 22; row += 1) {
    stack.handle({ type: "move", direction: "south" });
  }
  expect(term.toText()).toMatch(/›23 +Куртка/);
  expect(term.toText()).toContain("↑");
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot("colors");
  expect(game.state.core.time).toBe(0);
});

it("chooses among ground items, equips the knife and updates the HUD", () => {
  const { term, game, stack } = setupWorld();
  stack.handle({ type: "pickUp" });
  expect(term.toText()).toContain("КУЧА ВЕЩЕЙ");
  expect(term.toText()).toMatch(/Патрон +×8/);
  expect(term.toText()).toMatchSnapshot("ground");
  expect(term.toColorMap()).toMatchSnapshot("ground colors");
  expect(game.state.core.time).toBe(0);
  stack.handle({ type: "confirm" });
  // The search stays open after taking; with one thing left it closes for good.
  stack.handle({ type: "cancel" });
  expect(term.toText()).toContain("Вы подняли нож ×1.");
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toMatchSnapshot("selected");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("В РУКАХ И НА ТЕЛЕ");
  expect(term.toText()).toContain("Enter — снять");
  stack.handle({ type: "cancel" });
  expect(term.toText()).toContain("В руках Нож");
  expect(term.toText()).toContain("Вы экипировали нож.");
  expect(game.state.core.time).toBe(60);
});

it("draws the pile under the hero and drops a partial stack through the count control", () => {
  const { term, game, stack } = setupWorld();
  const origin = heroCell(term);
  expect(term.cellAt(origin.x, origin.y)?.ch).toBe("@");
  stack.handle({ type: "move", direction: "west" });
  expect(term.cellAt(origin.x, origin.y)?.ch).toBe("≡");
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "pickUp" });
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "cancel" });
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "splitStack" });
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Бросить 2 из 8");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toMatch(/Патрон +6 +0,12/);
  expect(itemsOnFloor(game.state.location, { x: 12, y: 10 })[0]).toMatchObject({
    templateId: "item.ammo",
    count: 2,
  });
});

function heroCell(term: MemoryTerminal): Point {
  return findText(term, "@");
}

function findText(term: MemoryTerminal, label: string): Point {
  for (const [y, line] of term.toText().split("\n").entries()) {
    const x = line.indexOf(label);
    if (x >= 0) {
      return { x, y };
    }
  }
  throw new Error(`Missing terminal text ${label}.`);
}

it("renders groups, columns and a fixed-width inventory list next to an expanding card", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  for (const templateId of ["item.knife", "item.jacket", "item.ammo"] as const) {
    expect(game.execute({ type: "dev.give", actor: 1, templateId, count: 1 }).ok).toBe(true);
  }
  stack.handle({ type: "openInventory" });
  for (const label of ["ОРУЖИЕ", "БРОНЯ", "ПАТРОНЫ"]) {
    expect(term.toText()).toContain(label);
  }
  expect(findText(term, "НОЖ").x).toBe(49);
  expect(term.toText()).toMatchSnapshot("narrow");
  expect(term.toColorMap()).toMatchSnapshot("narrow colors");
  term.resize(120, 40);
  // A tall window has a column of the places on the hero on the left: the card moves over.
  expect(findText(term, "НОЖ").x).toBe(73);
  expect(term.toText()).toMatchSnapshot("wide");
  expect(term.toColorMap()).toMatchSnapshot("wide colors");
});

it("stands worn things in a column of places with their pictures, the bag in one list", () => {
  const { term, game, stack } = setupWorld(120, 40, true);
  for (const templateId of ["item.knife", "item.jacket", "item.flashlight"] as const) {
    expect(game.execute({ type: "dev.give", actor: 1, templateId, count: 1 }).ok).toBe(true);
  }
  const player = game.state.location.entities[1]!;
  const jacket = player.inventory!.items.find(({ templateId }) => templateId === "item.jacket")!;
  game.execute({ type: "equip", actor: 1, item: jacket.id, slot: "body" });
  stack.handle({ type: "openInventory" });
  const lines = term.toText().split("\n");
  for (const place of ["в руках", "на теле", "свет", "пояс"]) {
    expect(lines.some((line) => line.slice(0, 22).includes(place))).toBe(true);
  }
  // The jacket is in its place on the left and not in the bag; the empty places say so.
  expect(lines.some((line) => line.slice(0, 22).includes("Куртка"))).toBe(true);
  expect(lines.some((line) => line.slice(22, 70).includes("Куртка"))).toBe(false);
  expect(lines.filter((line) => line.slice(0, 22).includes("пусто"))).toHaveLength(3);
  expect(lines.some((line) => line.slice(22, 70).includes("Нож"))).toBe(true);
  // The mouse picks a place as it picks a line; Enter takes the thing off.
  stack.handle({ type: "pointer", kind: "click", cell: findText(term, "Куртка") });
  expect(term.toText()).toContain("КУРТКА");
  stack.handle({ type: "confirm" });
  expect(player.equipment?.body).toBeUndefined();
  expect(
    term
      .toText()
      .split("\n")
      .some((line) => line.slice(22, 70).includes("Куртка")),
  ).toBe(true);
  // From the first line of the bag the cursor goes up into the places.
  game.execute({ type: "equip", actor: 1, item: jacket.id, slot: "body" });
  stack.requestRender();
  stack.handle({ type: "pointer", kind: "click", cell: findText(term, "Нож ") });
  expect(term.toText()).toContain("НОЖ");
  stack.handle({ type: "move", direction: "north" });
  expect(term.toText()).toContain("КУРТКА");
  // Left and right cross over at the same height: the jacket stands level with no line above the lamp.
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("ФОНАРЬ");
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toContain("КУРТКА");
  const knife = player.inventory!.items.find(({ templateId }) => templateId === "item.knife")!;
  game.execute({ type: "equip", actor: 1, item: knife.id, slot: "hand" });
  stack.requestRender();
  stack.handle({ type: "pointer", kind: "click", cell: findText(term, "Фонарь") });
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toContain("НОЖ");
});

it("selects an inventory item and updates its card on hover", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  for (const templateId of ["item.knife", "item.jacket"] as const) {
    expect(game.execute({ type: "dev.give", actor: 1, templateId, count: 1 }).ok).toBe(true);
  }
  stack.handle({ type: "openInventory" });
  const knife = findText(term, "Нож");
  const jacket = findText(term, "Куртка");
  expect(term.toText()).toContain("НОЖ");

  stack.handle({ type: "pointer", kind: "move", cell: jacket });
  expect(term.cellAt(jacket.x, jacket.y)?.bg).toBe("selection");
  expect(term.cellAt(knife.x, knife.y)?.bg).toBe("background");
  expect(term.toText()).toContain("КУРТКА");

  stack.handle({ type: "pointer", kind: "move", cell: findText(term, "ОРУЖИЕ") });
  stack.handle({ type: "pointer", kind: "leave" });
  expect(term.cellAt(jacket.x, jacket.y)?.bg).toBe("selection");
  expect(term.toText()).toContain("КУРТКА");
  expect(game.state.core.time).toBe(0);

  stack.handle({ type: "move", direction: "north" });
  expect(term.toText()).toContain("НОЖ");
  stack.handle({ type: "pointer", kind: "move", cell: jacket });
  stack.handle({ type: "confirm" });
  const player = game.state.location.entities[1];
  expect(player?.inventory?.items.find(({ id }) => id === player.equipment?.body)?.templateId).toBe(
    "item.jacket",
  );
});

it("wraps item navigation and jumps to the end or start of adjacent inventory groups", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  for (const templateId of ["item.knife", "item.jacket", "item.ammo", "item.flashlight"] as const) {
    expect(game.execute({ type: "dev.give", actor: 1, templateId, count: 1 }).ok).toBe(true);
  }
  stack.handle({ type: "openInventory" });
  const selected = (name: string) => {
    const row = term
      .toText()
      .split("\n")
      .find((line) => line.startsWith("│›"));
    expect(row?.slice(0, 48)).toContain(name);
  };
  selected("Нож");
  stack.handle({ type: "move", direction: "north" });
  selected("Фонарь");
  stack.handle({ type: "move", direction: "south" });
  selected("Нож");
  stack.handle({ type: "panCamera", direction: "north" });
  selected("Фонарь");
  stack.handle({ type: "panCamera", direction: "south" });
  selected("Нож");
  stack.handle({ type: "panCamera", direction: "south" });
  selected("Куртка");
  stack.handle({ type: "panCamera", direction: "south" });
  selected("Патрон");
  stack.handle({ type: "panCamera", direction: "north" });
  selected("Куртка");
});

it("activates the double-clicked inventory item like Enter", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  for (const templateId of ["item.knife", "item.jacket"] as const) {
    expect(game.execute({ type: "dev.give", actor: 1, templateId, count: 1 }).ok).toBe(true);
  }
  stack.handle({ type: "openInventory" });
  const click = (cell: Point, doubleClick?: true) =>
    stack.handle({ type: "pointer", kind: "click", cell, doubleClick });
  click(findText(term, "Куртка"));
  click(findText(term, "ОРУЖИЕ"), true);
  const player = game.state.location.entities[1]!;
  expect(player.equipment?.body).toBeUndefined();
  expect(game.state.core.time).toBe(0);

  click(findText(term, "Куртка"), true);
  expect(player.inventory?.items.find(({ id }) => id === player.equipment?.body)?.templateId).toBe(
    "item.jacket",
  );
  expect(player.equipment?.hand).toBeUndefined();

  click(findText(term, "Куртка"), true);
  expect(player.equipment?.body).toBeUndefined();
});

it("renders help from the binding table and closes it without taking a turn", () => {
  const { term, game, stack } = setupWorld();
  stack.handle({ type: "openHelp" });
  expect(term.toText()).toContain("СПРАВКА");
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot("colors");
  stack.handle({ type: "openHelp" });
  expect(term.toText()).toContain("F1 — справка");
  stack.push(
    createHelpScreen(stack, text, {
      source: [
        ...bindings,
        { section: "world", label: "wait", codes: ["F8"], action: { type: "wait" } },
      ],
    }),
  );
  expect(term.toText()).toMatch(/Пробел F8 +ждать/);
  expect(game.state.core.time).toBe(0);
});

it("paints the hero and changes the settler from neutral to hostile after being attacked", () => {
  const { term, stack } = setupWorld(80, 25, false, [
    { id: 6, templateId: "creature.settler", position: { x: 13, y: 10 } },
  ]);
  const hero = heroCell(term);
  expect(term.cellAt(hero.x, hero.y)?.fg).toBe("hero");
  expect(term.cellAt(hero.x + 1, hero.y)).toMatchObject({ ch: "s", fg: "neutral" });
  stack.handle({ type: "aimAttack" });
  stack.handle({ type: "move", direction: "east" });
  expect(term.cellAt(hero.x + 1, hero.y)).toMatchObject({ ch: "s", fg: "hostile" });
});

it("ages ordinary entries with turns and colors the journal by kind", () => {
  const { term, stack } = setupWorld();
  stack.handle({ type: "pickUp" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "cancel" });
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "dropItem" });
  stack.handle({ type: "cancel" });
  const visibleColors = () =>
    ["Вы подняли", "Вы экипировали", "Вы бросили", "нож ×1"].map((label) => {
      const { x, y } = findText(term, label);
      return term.cellAt(x, y)?.fg;
    });
  expect(visibleColors()).toEqual(["dim", "dim", "text", "item"]);
  stack.handle({ type: "openLog" });
  expect(visibleColors()).toEqual(["text", "dim", "dim", "item"]);
});

it("pauses on an emerging hostile and ignores held keys before and after acknowledgement", () => {
  let pulse: ((progress: number | undefined) => void) | undefined;
  let pulseCancelled = false;
  const start = buildStart({
    ...depot,
    actors: [{ id: 4, templateId: "creature.bandit", position: { x: 25, y: 10 } }],
  });
  start.location.entities[4]!.actor!.nextActAt = 100;
  const game = createGame({ content: depotContent, seed: "world-screen", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      animateNotice: (paint) => {
        pulse = paint;
        return () => {
          pulseCancelled = true;
        };
      },
    }),
  );
  expect(term.toText()).not.toContain("Пробел");
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Вы заметили угрозу: бандита.");
  expect(term.toText()).toContain("Пробел");
  const hero = heroCell(term);
  expect(term.cellAt(hero.x, hero.y)?.opacity).toBeLessThan(1);
  const prompt = findText(term, "Пробел");
  expect(prompt.y).toBe(findText(term, "Вы заметили угрозу: бандита.").y + 2);
  expect(term.toText()).not.toContain("Всё замерло");
  for (let x = prompt.x - 1; x <= prompt.x + "Пробел".length; x += 1) {
    expect(term.cellAt(x, prompt.y)).toMatchObject({ fg: "background", bg: "item" });
  }
  expect(pulse).toBeDefined();
  pulse?.(0.5);
  expect(term.cellAt(prompt.x, prompt.y)?.layers?.[0]?.opacity).toBeCloseTo(0.08);
  pulse?.(0);
  expect(term.cellAt(prompt.x, prompt.y)?.layers?.[0]?.opacity).toBeCloseTo(0.22);
  pulse?.(0.5);
  expect(term.cellAt(prompt.x, prompt.y)?.layers?.[0]?.opacity).toBeCloseTo(0.08);
  pulse?.(undefined);
  expect(term.cellAt(prompt.x, prompt.y)?.layers?.[0]?.opacity).toBeCloseTo(0.22);
  const paused = structuredClone(game.state);
  for (let repeat = 0; repeat < 20; repeat += 1) {
    stack.handle({ type: "move", direction: "east", repeat: true });
    stack.handle({ type: "wait", repeat: true });
  }
  stack.handle({ type: "cancel" });
  expect(game.state).toEqual(paused);
  expect(term.toText()).toContain("Пробел");
  stack.handle({ type: "wait" });
  expect(pulseCancelled).toBe(true);
  expect(term.toText()).not.toContain("Пробел");
  expect(term.cellAt(hero.x, hero.y)?.opacity).toBeUndefined();
  stack.handle({ type: "move", direction: "east", repeat: true });
  expect(game.state).toEqual(paused);
  stack.handle({ type: "move", direction: "east" });
  expect(game.state.core.time).toBe(paused.core.time + 100);
  expect(game.state.core.log.filter(({ priority }) => priority === "important")).toHaveLength(1);
});

it("uses foreground falloff with an ordinary background and preserves the hero color", () => {
  const { term } = setupWorld();
  const { x, y } = heroCell(term);
  const near = term.cellAt(x + 2, y)!;
  const far = term.cellAt(x + 10, y)!;
  expect(near.bg).toBe("background");
  expect(far.bg).toBe("background");
  expect(far.opacity).toBeLessThan(near.opacity ?? 1);
  expect(term.cellAt(x, y)).toEqual({ ch: "@", fg: "hero", bg: "background" });
});

it("uses an item's special tone on the map and in the cargo manifest", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const content = {
    ...depotContent,
    items: {
      ...depotContent.items,
      "item.knife": { ...depotContent.items["item.knife"], tone: "tech" },
    },
  } as const;
  const game = createGame({
    content,
    seed: "item-tone",
    start: buildStart({
      ...depot,
      actors: [],
      floorItems: depot.floorItems?.filter(({ templateId }) => templateId !== "item.ammo"),
    }),
  });
  stack.push(createWorldScreen(stack, game, content, text));
  const hero = heroCell(term);
  stack.handle({ type: "move", direction: "west" });
  expect(term.cellAt(hero.x, hero.y)).toMatchObject({ ch: "/", fg: "tech" });
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "pickUp" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "openInventory" });
  const { x, y } = findText(term, "Нож");
  expect(term.cellAt(x, y)).toMatchObject({ fg: "tech", bg: "selection" });
});

it.each([
  [80, 25],
  [120, 40],
])("renders the start and the next room at %s×%s", (cols, rows) => {
  const { term, game, stack } = setupWorld(cols, rows);
  expect(term.toText()).toMatchSnapshot("start");
  expect(term.toColorMap()).toMatchSnapshot("start colors");
  expect(term.toColorMap()).toContain("tech");
  expect(term.toColorMap()).not.toMatch(/psiGlow|\blit\b|\bglow\b|lurk/);
  for (let step = 0; step < 30; step += 1) {
    stack.handle({ type: "move", direction: "east" });
  }
  expect(game.state.location.entities[1]?.position).toEqual({ x: 42, y: 10 });
  expect(term.toText()).toMatchSnapshot("next room");
  expect(term.toColorMap()).toMatchSnapshot("next room colors");
});

it("looks up visible and explored tiles, and leaves unknown cells blank", () => {
  const { term, stack } = setupWorld();
  const origin = heroCell(term);
  const hover = (cell: Point) => stack.handle({ type: "pointer", kind: "move", cell });
  hover(origin);
  expect(term.toText().split("\n")[term.rows - 4]).not.toContain("Курьер");

  const unknown = { x: 70, y: origin.y };
  hover(unknown);
  expect(term.cellAt(unknown.x, unknown.y)).toBeUndefined();
  expect(term.toText()).not.toContain("Под курсором");

  for (let step = 0; step < 30; step += 1) {
    stack.handle({ type: "move", direction: "east" });
  }
  hover(origin);
  expect(term.cellAt(origin.x, origin.y)).toMatchObject({ ch: ".", fg: "memory" });
  expect(term.toText()).not.toContain("Пол (разведано)");
  stack.handle({ type: "pointer", kind: "leave" });
  expect(term.toText()).not.toContain("Под курсором");
});

it("fades the edge of sight and matches edge silhouettes to the terrain", () => {
  const { term, game, stack } = setupWorld(80, 25, true, [
    { id: 4, templateId: "creature.settler", position: { x: 23, y: 10 } },
  ]);
  const origin = heroCell(term);
  const east = (offset: number) => term.cellAt(origin.x + offset, origin.y);
  expect(east(5)?.opacity).toBeUndefined();
  for (let offset = 9; offset <= 12; offset += 1) {
    expect(east(offset)?.opacity).toBeLessThan(east(offset - 1)?.opacity ?? 1);
  }
  expect(east(11)).toMatchObject({
    ch: depotContent.creatures["creature.settler"].glyph.ch,
    fg: "floor",
  });
  const edgeOpacity = east(11)?.opacity;
  expect(east(13)).toBeUndefined();

  expect(game.execute({ type: "dev.teleport", actor: 1, to: { x: 24, y: 10 } }).ok).toBe(true);
  stack.requestRender();
  expect(east(1)).toMatchObject({ ch: depotContent.items["item.stimulant"].glyph.ch, fg: "floor" });
  expect(east(1)?.opacity).toBe(edgeOpacity);
  expect(game.execute({ type: "dev.teleport", actor: 1, to: { x: 26, y: 10 } }).ok).toBe(true);
  stack.requestRender();
  expect(east(1)).toMatchObject({ ch: ".", fg: "memory" });
});

it("follows the walk across the map and keeps the hero visible after resize", () => {
  const { term, game, stack } = setupWorld();
  for (let step = 0; step < 76; step += 1) {
    stack.handle({ type: "move", direction: "east" });
  }
  expect(game.state.location.entities[1]?.position).toEqual({ x: 88, y: 10 });
  expect(heroCell(term).x).toBeLessThan(79);
  term.resize(120, 40);
  expect(heroCell(term).x).toBeLessThan(119);
  expect(term.toText()).toContain("F1 — справка");
});

it("leaves turn and state untouched on a wall and scrolls back to earlier journal entries", () => {
  const { term, game, stack } = setupWorld();
  for (let step = 0; step < 9; step += 1) {
    stack.handle({ type: "move", direction: "west" });
  }
  const state = structuredClone(game.state);
  for (let step = 0; step < 28; step += 1) {
    stack.handle({ type: "move", direction: "west" });
  }
  expect(game.state).toEqual(state);
  expect(term.toText()).toContain(text.t("command.blockedTile"));
  for (let entry = 0; entry < 14; entry += 1) {
    stack.handle({ type: "pickUp" });
    stack.handle({ type: "move", direction: entry % 2 ? "west" : "southWest" });
  }
  stack.handle({ type: "openLog" });
  expect(term.toText()).toContain(text.t("ui.log.title").toUpperCase());
  expect(term.toText()).not.toContain("Вы вошли в локацию");

  for (let step = 0; step < 30; step += 1) {
    stack.handle({ type: "move", direction: "north" });
  }
  expect(term.toText()).toContain("03:28  · Вы вошли в локацию");
  expect(game.state).toEqual(state);
  stack.handle({ type: "cancel" });
  stack.handle({ type: "wait" });
  expect(game.state.core.time).toBe(state.core.time + 100);
  expect(game.state.core.log).toEqual(state.core.log);
});

it("validates the authored map, reachable floor, palette and localized names", () => {
  const { location } = buildStart(depot);
  expect(location.width).toBeGreaterThanOrEqual(120);
  expect(location.height).toBeGreaterThanOrEqual(60);
  const templates = [
    ...depotContent.tiles,
    ...Object.values(depotContent.creatures),
    ...Object.values(depotContent.items),
  ];
  expect(new Set(templates.map(({ id }) => id)).size).toBe(templates.length);
  for (const template of templates) {
    expect(text.has(template.nameKey), template.nameKey).toBe(true);
    const role = "fg" in template.glyph ? template.glyph.fg : undefined;
    if (role !== undefined) {
      expect(isColorId(role), role).toBe(true);
    }
    if ("descriptionKey" in template) {
      expect(text.has(template.descriptionKey)).toBe(true);
    }
  }
  expect(text.has(`${location.id}.name`)).toBe(true);
  expect(Object.hasOwn(depotContent.creatures, depot.player.templateId)).toBe(true);
  for (const actor of depot.actors) {
    const tile = location.tiles[cellIndex(actor.position, location.width)];
    expect(Object.hasOwn(depotContent.creatures, actor.templateId)).toBe(true);
    expect(tile !== undefined && depotContent.tiles[tile]?.passable).toBe(true);
  }
  for (const creature of Object.values(depotContent.creatures)) {
    expect(Object.hasOwn(ruLexicon.verbs, creature.naturalWeapon.verbKey)).toBe(true);
    if ("brain" in creature) {
      expect(Object.hasOwn(depotContent.brains, creature.brain)).toBe(true);
    }
  }

  const start = depot.player.position;
  const visited = new Set([cellIndex(start, location.width)]);
  const frontier: Point[] = [start];
  for (const point of frontier) {
    for (const next of neighbors(location, point)) {
      const index = cellIndex(next, location.width);
      const tile = location.tiles[index];
      if (tile !== undefined && depotContent.tiles[tile]?.passable && !visited.has(index)) {
        visited.add(index);
        frontier.push(next);
      }
    }
  }
  const unreachable = [...location.tiles.entries()].flatMap(([index, tile]) =>
    depotContent.tiles[tile]?.passable && !visited.has(index)
      ? [cellPoint(index, location.width)]
      : [],
  );
  // Behind the weak wall, and the storeroom behind its code lock.
  const storeroom = [20, 21, 22].flatMap((y) => [4, 5, 6, 7, 8].map((x) => ({ x, y })));
  const pocket = [20, 21, 22, 23, 24, 25, 26].flatMap((y) => [22, 23, 24].map((x) => ({ x, y })));
  // The cover range is behind a closed door.
  const range = Array.from({ length: 13 * 20 }, (_, i) => ({
    x: 34 + (i % 20),
    y: 23 + Math.floor(i / 20),
  })).filter(
    (point) => depotContent.tiles[location.tiles[cellIndex(point, location.width)]!]?.passable,
  );
  const order = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    a.y - b.y || a.x - b.x;
  expect(unreachable.sort(order)).toEqual([...storeroom, ...pocket, ...range].sort(order));
});

it("shows visible creatures, current health and an explicit attack direction prompt", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const game = createDepotGame();
  stack.push(createWorldScreen(stack, game, depotContent, text));
  expect(term.toText()).toContain("32/32");
  const map = term.toText().split("\n").slice(4, -3).join("\n");
  expect(map).toMatch(/r/);
  expect(map).not.toMatch(/[cbm]/);

  stack.handle({ type: "aimAttack" });
  expect(term.toText()).toContain(text.t("ui.world.aimAttack"));
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toContain(text.t("command.noTarget"));
  expect(game.state.core.time).toBe(0);
});

it("shows the death screen and returns to the main menu", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const start = buildStart({ ...depot, player: { ...depot.player, position: { x: 19, y: 10 } } });
  for (const [id, x] of [
    [60, 22],
    [61, 23],
  ] as const) {
    start.location.entities[id] = {
      id,
      templateId: "creature.rat",
      actor: { nextActAt: 0 },
      position: { x, y: 10 },
    };
  }
  const player = start.location.entities[1];
  if (player) {
    player.health = { hp: 1 };
  }
  const game = createGame({ content: depotContent, seed: "screen-death", start });
  const font = createFontSettings({ readFontSize: () => 16, writeFontSize: () => {} }, () => {});
  stack.push(
    createMainMenu(stack, text, font, {
      newGame: () => createWorldScreen(stack, game, depotContent, text),
    }),
  );
  stack.handle({ type: "confirm" });
  for (let i = 0; i < 10 && game.state.location.entities[1]; i += 1) {
    stack.handle({ type: "wait" });
  }
  expect(term.toText()).toContain(`Крыса. ${text.t("location.depot.name")}`);
  expect(term.toText()).toContain("Итоги пути");
  expect(game.state.core.statistics.damageTaken).toBe(1);
  stack.handle({ type: "showStatistics" });
  expect(term.toText()).toContain("Причина смерти");
  expect(term.toText()).toContain("Крыса");
  stack.handle({ type: "cancel" });
  stack.handle({ type: "cancel" });
  expect(term.toText()).toContain(text.t("ui.menu.newGame"));
});

it("puts the space key on its own line under the notice", () => {
  const message = "А".repeat(65);
  const translator = createTranslator(
    "ru",
    { ...ruMessages, "log.threatSpotted": message },
    ruLexicon,
  );
  const start = buildStart({
    ...depot,
    actors: [{ id: 4, templateId: "creature.bandit", position: { x: 25, y: 10 } }],
  });
  start.location.entities[4]!.actor!.nextActAt = 100;
  const game = createGame({ content: depotContent, seed: "world-screen", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, translator));
  stack.handle({ type: "move", direction: "east" });
  const startOfMessage = findText(term, message);
  expect(findText(term, "Пробел")).toEqual({ x: startOfMessage.x + 1, y: startOfMessage.y + 2 });
});

it("groups two newly visible enemies into a single important notice", () => {
  const start = asciiStart(["............b...", "@...............", "............b..."], {
    ".": { tile: 0 },
    "@": { tile: 0, player: true, creature: "creature.courier" },
    b: { tile: 0, creature: "creature.bandit" },
  });
  for (const id of [2, 3]) {
    start.location.entities[id]!.actor!.nextActAt = 100;
  }
  const game = createGame({ content: depotContent, seed: "threat-group", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const threats: number[] = [];
  game.subscribe((events) => {
    for (const event of events) {
      if (event.type === "threatSpotted") {
        threats.push(1 + (event.otherThreats?.length ?? 0));
      }
    }
  });
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "move", direction: "east" });
  expect(threats).toEqual([2]);
  expect(term.toText()).toContain("Пробел");
  stack.handle({ type: "wait" });
  expect(term.toText()).not.toContain("Пробел");
  expect(game.state.core.log.filter(({ priority }) => priority === "important")).toHaveLength(1);
});

it("opens cargo, character and help from the HUD and toggles an equipped flashlight", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  const cargo = findText(term, "Груз");
  const help = findText(term, "F1");
  const health = findText(term, "ЗДР");
  stack.handle({ type: "pointer", kind: "move", cell: cargo });
  expect(term.cellAt(cargo.x, cargo.y)?.layers).toContainEqual({
    color: "wall",
    opacity: 0.2,
    backgroundOnly: true,
  });
  expect(term.cellAt(health.x, health.y)?.layers).toBeUndefined();
  stack.handle({ type: "pointer", kind: "move", cell: help });
  expect(term.cellAt(cargo.x, cargo.y)?.layers).toBeUndefined();
  expect(term.cellAt(help.x, help.y)?.layers).toBeDefined();
  stack.handle({ type: "pointer", kind: "leave" });
  expect(term.cellAt(help.x, help.y)?.layers).toBeUndefined();
  const click = (label: string) =>
    stack.handle({ type: "pointer", kind: "click", cell: findText(term, label) });
  click("Груз");
  expect(term.toText()).toContain("ОПИСЬ ГРУЗА");
  stack.handle({ type: "cancel" });
  click("F1");
  expect(term.toText()).toContain("СПРАВКА");
  stack.handle({ type: "cancel" });
  expect(
    game.execute({ type: "dev.give", actor: 1, templateId: "item.flashlight", count: 1 }).ok,
  ).toBe(true);
  const lamp = game.state.location.entities[1]?.inventory?.items.find(
    ({ templateId }) => templateId === "item.flashlight",
  );
  if (!lamp) {
    throw new Error("Missing flashlight in the test inventory.");
  }
  expect(game.execute({ type: "equip", actor: 1, item: lamp.id, slot: "light" }).ok).toBe(true);
  stack.requestRender();
  click("Фонарь выкл.");
  expect(term.toText()).toContain("Фонарь вкл.");
  click("Фонарь вкл.");
  expect(term.toText()).toContain("Фонарь выкл.");
  expect(game.execute({ type: "dev.setLevel", actor: 1, level: 2 }).ok).toBe(true);
  stack.requestRender();
  click("H · Очки");
  expect(term.toText()).toContain("ХАРАКТЕРИСТИКИ И ПЕРКИ");
});

function walkingWorld(map: readonly string[]) {
  const start = asciiStart(map, {
    ".": { tile: 0 },
    "#": { tile: 1 },
    "@": { tile: 0, player: true, creature: "creature.courier" },
    c: { tile: 0, creature: "creature.cat" },
  });
  const game = createGame({ content: depotContent, seed: "walk-test", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (render) => render());
  const queue = new Map<number, () => void>();
  let scheduled = 0;
  const screen = createWorldScreen(stack, game, depotContent, text, {
    scheduleWalk(delay, next) {
      expect(delay).toBe(185);
      const id = ++scheduled;
      queue.set(id, next);
      return () => {
        queue.delete(id);
      };
    },
  });
  stack.push(screen);
  const player = () => game.state.location.entities[1]!.position!;
  const next = () => {
    const item = queue.entries().next().value;
    if (!item) {
      throw new Error("No walk step scheduled.");
    }
    queue.delete(item[0]);
    item[1]();
    stack.requestRender();
  };
  return { game, term, stack, screen, player, next, queue };
}

it("previews on Shift and walks one scheduled step at a time, even after releasing Shift", () => {
  const { term, stack, player, next, queue } = walkingWorld([".......", ".@.....", "......."]);
  const hero = heroCell(term);
  const cell = { x: hero.x + 4, y: hero.y };
  stack.handle({ type: "pointer", kind: "move", cell });
  expect(term.toText().split("\n")[term.rows - 4]?.slice(1, -1).trim()).toBe("");
  expect(term.toText().split("\n")[4]?.slice(1, -1).trim()).toBe("");
  expect(term.cellAt(cell.x, cell.y)?.ch).not.toBe("○");
  stack.handle({ type: "shift", pressed: true });
  expect(term.cellAt(cell.x, cell.y)?.ch).toBe("○");
  stack.handle({ type: "pointer", kind: "click", cell, shift: true });
  expect(player()).toEqual({ x: 1, y: 1 });
  stack.handle({ type: "shift", pressed: false });
  for (let x = 2; x <= 5; x += 1) {
    next();
    expect(player()).toEqual({ x, y: 1 });
  }
  expect(queue.size).toBe(0);
});

it("draws through unexplored cells and politely stops when it discovers the target is a wall", () => {
  const { game, term, stack, queue, next } = walkingWorld(["@.............#"]);
  const hero = heroCell(term);
  expect(game.state.location.explored[14]).toBe(0);
  const cell = { x: hero.x + 14, y: hero.y };
  stack.handle({ type: "pointer", kind: "move", cell, shift: true });
  expect(term.cellAt(cell.x, cell.y)).toMatchObject({ ch: "○", fg: "hero" });
  stack.handle({ type: "pointer", kind: "click", cell, shift: true });
  for (let i = 0; i < 15 && queue.size; i += 1) {
    next();
  }
  expect(term.toText()).toContain("Мне туда не пройти.");
  expect(queue.size).toBe(0);
});

it("merges an immediate special attack with the sighting and forgets the route", () => {
  const { game, term, stack, screen, player, next, queue } = walkingWorld([
    ".......",
    ".@#.c..",
    ".......",
    ".......",
  ]);
  const hero = heroCell(term);
  stack.handle({ type: "pointer", kind: "click", cell: { x: hero.x, y: hero.y + 2 }, shift: true });
  next();
  expect(player()).toEqual({ x: 1, y: 2 });
  expect(screen.isAwaitingNotice()).toBe(true);
  expect(game.state.core.log.filter(({ priority }) => priority === "important")).toMatchObject([
    { key: "log.threatSpotted.preparing" },
  ]);
  expect(term.toText()).toContain("готовится атаковать!");
  stack.handle({ type: "wait" });
  expect(screen.isAwaitingNotice()).toBe(false);
  expect(queue.size).toBe(0);
  expect(player()).toEqual({ x: 1, y: 2 });
});

it("walks around a known wall and cancels the remaining route when a menu covers the map", () => {
  const { queue, next, player, stack, term } = walkingWorld([".......", ".@.#...", "......."]);
  const hero = heroCell(term);
  const cell = { x: hero.x + 4, y: hero.y };
  stack.handle({ type: "pointer", kind: "click", cell, shift: true });
  next();
  next();
  expect(player().y).not.toBe(1);
  expect(queue.size).toBe(1);
  stack.handle({ type: "openInventory" });
  expect(queue.size).toBe(0);
  expect(term.toText()).toContain("ОПИСЬ ГРУЗА");
});

it("skips short interruptions in a hostile actor's visibility and persists the cooldown", () => {
  const scenario = asciiStart([".......", ".@#.b..", "......."], {
    ".": { tile: 0 },
    "#": { tile: 1 },
    "@": { tile: 0, player: true, creature: "creature.courier" },
    b: { tile: 0, creature: "creature.bandit" },
  });
  scenario.location.entities[2]!.actor!.nextActAt = 1000;
  const game = createGame({ content: depotContent, seed: "sighting-cooldown", start: scenario });
  const south = { type: "move", actor: 1, direction: "south" } as const;
  const north = { ...south, direction: "north" } as const;
  const wait = { type: "wait", actor: 1 } as const;
  const sightings = (instance: typeof game) =>
    instance.state.core.log.filter(({ key }) => key.startsWith("log.threatSpotted")).length;

  expect(game.execute(south).ok).toBe(true);
  expect(sightings(game)).toBe(1);
  expect(game.execute(north).ok).toBe(true);
  expect(game.state.core.recentThreats?.[2]).toBe(6);
  const decoded = decodeSave(encodeSave("sighting", game.snapshot()), depotContent);
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) {
    return;
  }
  const restored = loadGame(decoded.value.snapshot, depotContent);
  expect(restored.execute(south).ok).toBe(true);
  expect(sightings(restored)).toBe(1);
  expect(restored.execute(north).ok).toBe(true);
  for (let i = 0; i < 6; i += 1) {
    const result = restored.execute(wait);
    if (!result.ok) {
      throw new Error(result.reason);
    }
  }
  expect(restored.execute(south).ok).toBe(true);
  expect(sightings(restored)).toBe(2);
});

it("pans the map without advancing time or moving the player", () => {
  const map = ".".repeat(180);
  const { game, stack, term, player } = walkingWorld([
    map,
    ".".repeat(90) + "@" + ".".repeat(89),
    map,
  ]);
  const initial = heroCell(term);
  const at = game.state.core.time;
  stack.handle({ type: "panCamera", direction: "east" });
  expect(heroCell(term)).toEqual({ x: initial.x - 1, y: initial.y });
  for (let i = 0; i < 100; i += 1) {
    stack.handle({ type: "panCamera", direction: "east" });
  }
  expect(heroCell(term).x).toBeGreaterThan(10);
  const edge = heroCell(term);
  stack.handle({ type: "panCamera", direction: "east" });
  expect(heroCell(term)).toEqual(edge);
  expect(player()).toEqual({ x: 90, y: 1 });
  expect(game.state.core.time).toBe(at);
});

it("takes a short detour around a single known wall without straying from the direct route", () => {
  const { term, stack, player, next, queue } = walkingWorld([
    "...............",
    "...............",
    ".@.....#.......",
    "...............",
    "...............",
  ]);
  const hero = heroCell(term);
  const cell = { x: hero.x + 11, y: hero.y };
  stack.handle({ type: "pointer", kind: "click", cell, shift: true });
  const positions = [];
  while (queue.size && positions.length < 15) {
    next();
    positions.push(player());
  }
  expect(positions).toHaveLength(11);
  expect(positions.filter(({ y }) => y !== 2)).toHaveLength(1);
  expect(player()).toEqual({ x: 12, y: 2 });
});

it("validates the sighting cooldown in a v29 save", () => {
  expect(decodeSave(sightingFixture, depotContent)).toMatchObject({
    ok: true,
    value: { snapshot: { core: { recentThreats: { 2: 6 } } } },
  });
  expect(decodeSave(sightingFixture.replace('"2": 6', '"2": 7'), depotContent).ok).toBe(false);
});

it.each([
  [9, "warn"],
  [12, "hostile"],
  [14, "danger"],
] as const)("colors the %s kg HUD value and the inventory and character bars", (kg, tone) => {
  const start = asciiStart(["@."], {
    ".": { tile: 0 },
    "@": { tile: 0, player: true, creature: "creature.courier" },
  });
  start.location.entities[1]!.inventory = {
    items: [{ id: 20, templateId: "item.ammo", count: kg * 50 }],
  };
  const game = createGame({ content: depotContent, seed: "cargo-tone", start });
  const term = new MemoryTerminal(100, 30);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const value = `${kg}/15 кг`;
  const assertBarColor = () => {
    const { x, y } = findText(term, value);
    expect(term.cellAt(x, y)?.fg).toBe(tone);
    const row = term.toText().split("\n")[y]!;
    const bar = row.lastIndexOf("━".repeat(8));
    expect(bar).toBeGreaterThan(-1);
    const start = row.lastIndexOf(" ", bar) + 1;
    expect(term.cellAt(start, y)?.fg).toBe(tone);
  };
  const hud = findText(term, value);
  expect(term.cellAt(hud.x, hud.y)?.fg).toBe(tone);
  expect(term.toText().split("\n")[hud.y + 1]).not.toContain("━");
  stack.handle({ type: "openCharacter" });
  assertBarColor();
  stack.handle({ type: "cancel" });
  stack.handle({ type: "openInventory" });
  assertBarColor();
});

it("lets what the hero sees underfoot appear in the log without lighting up the panel", () => {
  const start = asciiStart(["@."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const position = { x: 1, y: 0 };
  start.location.entities[5] = {
    id: 5,
    position,
    item: { id: 5, templateId: "item.pipe", count: 1 },
  };
  const game = createGame({ content: depotContent, seed: "quiet-sight", start });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let flashes = 0;
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      animateMessages: () => {
        flashes += 1;
        return () => {};
      },
    }),
  );
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Вы видите:");
  expect(flashes).toBe(0);
  stack.handle({ type: "pickUp" });
  expect(flashes).toBe(1);
});
