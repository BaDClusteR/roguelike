import { expect, it } from "vitest";
import { depot, depotContent, depotTools } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { cellIndex } from "../sim/core/grid";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { throwPath } from "../sim/rules/devices";
import { activeFlares, flareLightAt } from "../sim/rules/flares";
import { itemsOnFloor } from "../sim/rules/items";
import { smokeField } from "../sim/rules/smoke";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v11.json?raw";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import type { ItemTemplateId } from "../sim/state/items";
import { catchUp } from "../sim/world/catch-up";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const legend = {
  ".": { tile: 0 },
  "#": { tile: 1 },
  "@": { tile: 0, creature: "creature.courier", player: true },
  r: { tile: 0, creature: "creature.rat" },
  c: { tile: 0, creature: "creature.cat" },
} as const;
const second = TICKS_PER_SECOND;

function setup(rows: readonly string[], templateId: ItemTemplateId, count = 1) {
  const start = asciiStart(rows, legend);
  start.location.entities[1]!.inventory = { items: [{ id: 20, templateId, count }] };
  return createGame({ start, content: depotContent, seed: "devices", allowDevCommands: true });
}

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function advance(game: Game, seconds: number) {
  run(game, { type: "dev.advanceTime", actor: 1, ticks: seconds * second });
}

it("spreads dense smoke from the landing cell, weakens it and clears it after 150 seconds", () => {
  function play() {
    const game = setup(["@................"], "item.smokeGrenade", 2);
    const target = { x: 6, y: 0 };
    expect(game.execute({ type: "throw", actor: 1, item: 20, target: { x: 9, y: 0 } })).toEqual({
      ok: false,
      reason: "command.outOfRange",
    });
    expect(game.isVisible(target)).toBe(true);
    const events = run(game, { type: "throw", actor: 1, item: 20, target });
    expect(events).toContainEqual(expect.objectContaining({ type: "itemThrown" }));
    expect(game.state.location.entities[1]?.inventory?.items[0]?.count).toBe(1);
    expect(game.state.location.devices?.[21]?.position).toEqual(target);
    const density = (x: number) =>
      smokeField(depotContent, game.state.location, game.state.core.time)?.[x] ?? 0;
    expect(density(6)).toBe(100);
    expect(density(11)).toBe(0);
    advance(game, 4);
    expect(density(11)).toBeGreaterThan(50);
    expect(density(12)).toBeGreaterThan(50);
    expect(game.isVisible(target)).toBe(false);
    advance(game, 120);
    expect(density(6)).toBeLessThan(40);
    advance(game, 25);
    expect(game.state.core.time).toBe(150 * second);
    expect(game.state.location.devices).toBeUndefined();
    expect(density(6)).toBe(0);
    expect(game.isVisible(target)).toBe(true);
    return stateHash(game.state);
  }
  expect(play()).toBe(play());
});

it("backs a grenade away from the wall and keeps smoke on the impact side", () => {
  const game = setup(["@...#....."], "item.smokeGrenade");
  const events = run(game, { type: "throw", actor: 1, item: 20, target: { x: 7, y: 0 } });
  const thrown = events.find((event) => event.type === "itemThrown");
  expect(thrown?.trajectory.map(({ x }) => x)).toEqual([0, 1, 2, 3, 3, 2, 1]);
  expect(game.state.location.entities[1]?.inventory?.items).toEqual([]);
  expect(game.state.location.devices?.[20]?.position).toEqual({ x: 1, y: 0 });
  advance(game, 5);
  const density = smokeField(depotContent, game.state.location, game.state.core.time)!;
  expect(density[1]).toBe(100);
  expect(density.slice(4).every((value) => value === 0)).toBe(true);
});

it("reflects only the blocked axis of an angled throw", () => {
  const game = setup(
    [".....#.......", "....@#.......", ".....#.......", ".....#.......", ".....#......."],
    "item.flare",
  );
  const events = run(game, { type: "throw", actor: 1, item: 20, target: { x: 8, y: 3 } });
  const thrown = events.find((event) => event.type === "itemThrown");
  expect(thrown?.trajectory).toEqual([
    { x: 4, y: 1 },
    { x: 4, y: 1 },
    { x: 3, y: 2 },
    { x: 2, y: 2 },
  ]);
  expect(game.state.location.devices?.[20]?.position).toEqual({ x: 2, y: 2 });
});

it("uses strength and individual item mass to limit the same command for devices and ordinary cargo", () => {
  const game = setup(["@.............."], "item.smokeGrenade");
  run(game, { type: "dev.setStat", actor: 1, attribute: "strength", value: 3 });
  const target = { x: 8, y: 0 };
  expect(game.execute({ type: "throw", actor: 1, item: 20, target })).toEqual({
    ok: false,
    reason: "command.outOfRange",
  });
  run(game, { type: "dev.setStat", actor: 1, attribute: "strength", value: 8 });
  const heavy = game.state.core.nextId;
  run(game, { type: "dev.give", actor: 1, templateId: "item.rocketLauncher", count: 1 });
  expect(game.execute({ type: "throw", actor: 1, item: heavy, target })).toEqual({
    ok: false,
    reason: "command.outOfRange",
  });
  run(game, { type: "equip", actor: 1, item: heavy, slot: "hand" });
  run(game, { type: "throw", actor: 1, item: heavy, target: { x: 3, y: 0 } });
  expect(game.state.location.entities[1]?.equipment?.hand).toBeUndefined();
  expect(itemsOnFloor(game.state.location, { x: 3, y: 0 })).toMatchObject([
    { id: heavy, templateId: "item.rocketLauncher", count: 1 },
  ]);
  run(game, { type: "throw", actor: 1, item: 20, target });
  expect(game.state.location.devices?.[20]?.position).toEqual(target);
});

it("casts a red light with a fading radius and leaves one spent casing after expiry", () => {
  const game = setup(["@.....#......", "............."], "item.flare");
  const position = { x: 4, y: 0 };
  run(game, { type: "throw", actor: 1, item: 20, target: position });
  const flare = () => activeFlares(depotContent, game.state.location, game.state.core.time)[0]!;
  const intensity = (x: number, y: number) =>
    flareLightAt(depotContent, game.state.location, { x, y }, flare(), undefined);
  expect(flare().radius).toBe(7);
  expect(intensity(4, 0)).toBe(1);
  expect(intensity(2, 0)).toBeLessThan(intensity(3, 0));
  expect(intensity(7, 0)).toBe(0);
  expect(itemsOnFloor(game.state.location, position)).toEqual([]);
  advance(game, 24);
  expect(flare()).toMatchObject({ radius: 7, scary: false });
  advance(game, 5);
  expect(flare()).toMatchObject({ radius: 3.5 });
  advance(game, 5);
  expect(activeFlares(depotContent, game.state.location, game.state.core.time)).toEqual([]);
  expect(itemsOnFloor(game.state.location, position)).toMatchObject([
    { id: 20, templateId: "item.spentFlare", count: 1 },
  ]);
  advance(game, 10);
  expect(itemsOnFloor(game.state.location, position)).toHaveLength(1);
});

it.each(["r", "c"])("makes %s flee the flare only while it is scary", (animal) => {
  const make = () => setup([`@....${animal}..........`], "item.flare");
  for (const [target, direction] of [
    [4, 1],
    [7, -1],
  ] as const) {
    const game = make();
    const events = run(game, { type: "throw", actor: 1, item: 20, target: { x: target, y: 0 } });
    const firstMove = events.find(({ type, actor }) => type === "actorMoved" && actor === 2);
    expect(firstMove).toMatchObject({ to: { x: 5 + direction, y: 0 } });
    if (direction === 1) {
      const saved = game.snapshot();
      saved.core.time = 10 * second;
      for (const { actor } of Object.values(saved.locations[0]!.entities)) {
        if (actor) {
          actor.nextActAt = saved.core.time;
        }
      }
      const restored = loadGame(saved, depotContent);
      const from = restored.state.location.entities[2]!.position!;
      const aftermath = run(restored, { type: "wait", actor: 1 });
      if (animal === "r") {
        // A lone rat no longer freezes once the light is gone: it creeps back, out of reach.
        expect(restored.state.location.entities[2]!.position!.x).toBeLessThan(from.x);
        expect(restored.state.location.entities[2]!.position!.x).toBeGreaterThan(2);
      } else {
        expect(aftermath).toContainEqual(
          expect.objectContaining({ type: "actorMoved", actor: 2, to: { x: from.x - 1, y: 0 } }),
        );
      }
    }
  }
});

it("makes a cat abandon a prepared leap when the flare lands nearby", () => {
  const game = setup(["@....c..........."], "item.flare");
  const saved = game.snapshot();
  saved.locations[0]!.entities[2]!.combat = { preparation: { cells: [{ x: 3, y: 0 }] } };
  const restored = loadGame(saved, depotContent);
  const events = run(restored, { type: "throw", actor: 1, item: 20, target: { x: 4, y: 0 } });
  expect(events).not.toContainEqual(expect.objectContaining({ type: "specialReleased" }));
  expect(events).toContainEqual(
    expect.objectContaining({ type: "actorMoved", actor: 2, to: { x: 6, y: 0 } }),
  );
  expect(restored.state.location.entities[2]?.combat?.preparation).toBeUndefined();
});

it("attenuates a flare beam through smoke while leaving other directions lit", () => {
  const game = setup([".............", "@............", "............."], "item.flare");
  const origin = { x: 5, y: 1 };
  run(game, { type: "throw", actor: 1, item: 20, target: origin });
  const { location, core } = game.state;
  const flare = activeFlares(depotContent, location, core.time)[0]!;
  const smoke = new Uint8Array(location.tiles.length);
  for (const x of [6, 7, 8]) {
    smoke[cellIndex({ x, y: 1 }, location.width)] = 100;
  }
  expect(flareLightAt(depotContent, location, { x: 9, y: 1 }, flare, smoke)).toBe(0);
  expect(flareLightAt(depotContent, location, { x: 1, y: 1 }, flare, smoke)).toBeGreaterThan(0);
});

it("lets a cat lose the courier's trail in dense smoke", () => {
  const game = setup([".......@.......c......"], "item.smokeGrenade");
  const cat = () => game.state.location.entities[2]!;
  run(game, { type: "wait", actor: 1 });
  expect(cat().brain?.memory.lastSeenAt).toEqual({ x: 7, y: 0 });
  const before = cat().position!.x;
  run(game, { type: "throw", actor: 1, item: 20, target: { x: 10, y: 0 } });
  expect(cat().brain?.memory.lostInSmokeAt).toBeDefined();
  run(game, { type: "dev.teleport", actor: 1, to: { x: 0, y: 0 } });
  advance(game, 1);
  expect(cat().position!.x).toBeLessThan(before);
  advance(game, 4);
  expect(cat().brain?.memory.targetId).toBeUndefined();
  expect(cat().brain?.memory.lastSeenAt).toBeUndefined();
  expect(game.state.location.entities[1]?.health?.hp).toBe(32);
});

it("aims a flare from the inventory and draws a red light around the landing marker", () => {
  const game = setup(["............", "@...........", "............"], "item.flare");
  const term = new MemoryTerminal(96, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const text = createTranslator("ru", ruMessages, ruLexicon);
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openInventory" });
  // Enter only hangs it on the belt; it is thrown by Shift+G.
  expect(term.toText()).toContain("Enter — на пояс");
  stack.handle({ type: "confirm" });
  expect(game.state.location.entities[1]?.equipment?.belt).toBe(20);
  expect(term.toText()).toContain("Enter — снять с пояса");
  const hung = game.state.core.time;
  stack.handle({ type: "throwItem" });
  expect(term.toText()).toContain("Бросок — Фальшфейер");
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "move", direction: "east" });
  // Aiming takes no time.
  expect(game.state.core.time).toBe(hung);
  stack.handle({ type: "confirm" });
  const lines = term.toText().split("\n");
  const y = lines.findIndex((line) => line.includes("@.*"));
  const x = lines[y]!.indexOf("*");
  expect(term.cellAt(x, y)?.fg).toBe("flareLight");
  expect(term.cellAt(x + 1, y)?.layers?.[0]?.color).toBe("flareLight");
  expect(term.cellAt(x + 1, y)?.layers?.[0]?.opacity).toBeGreaterThan(
    term.cellAt(x + 2, y)?.layers?.[0]?.opacity ?? 0,
  );
  stack.handle({ type: "pointer", kind: "move", cell: { x, y } });
  expect(term.toText()).toContain("горит фальшфейер");
});

it("shows a flare in flight, starts light on landing and gradually expands the red radius", () => {
  const game = setup(["@.........."], "item.flare");
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const text = createTranslator("ru", ruMessages, ruLexicon);
  let paint: ((progress: number | undefined) => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      animateThrow: (_duration, frame) => {
        paint = frame;
      },
    }),
  );
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("@"));
  const col = term.toText().split("\n")[row]!.indexOf("@");
  const cell = (dx: number) => term.cellAt(col + dx, row);
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "throwItem" });
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "confirm" });
  expect(paint).toBeDefined();
  expect(game.state.location.devices?.[20]?.startedAt).toBe(0);
  expect(game.state.core.time).toBe(second);
  paint?.(0.25);
  expect(cell(1)).toMatchObject({ ch: "!", fg: "danger" });
  expect(cell(2)?.layers).toBeUndefined();
  expect(term.toText()).not.toContain("Вы бросили");
  stack.handle({ type: "move", direction: "east", repeat: true });
  expect(game.state.core.time).toBe(second);
  paint?.(0.42);
  expect(cell(2)).toMatchObject({ ch: "*", fg: "flareLight" });
  expect(cell(4)?.layers).toBeUndefined();
  paint?.(0.86);
  expect(cell(4)?.layers?.[0]?.color).toBe("flareLight");
  paint?.(undefined);
  expect(term.toText()).toContain("Вы бросили");
  expect(game.state.core.time).toBe(second);
});

it("uses the generic inventory action and shows a bouncing grenade before there is smoke", () => {
  const game = setup(["@...#......"], "item.smokeGrenade");
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const text = createTranslator("ru", ruMessages, ruLexicon);
  let paint: ((progress: number | undefined) => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      animateThrow: (_duration, frame) => {
        paint = frame;
      },
    }),
  );
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("@"));
  const col = term.toText().split("\n")[row]!.indexOf("@");
  const cell = (dx: number) => term.cellAt(col + dx, row);
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "throwItem" });
  for (let x = 0; x < 7; x += 1) {
    stack.handle({ type: "move", direction: "east" });
  }
  stack.handle({ type: "confirm" });
  paint?.(0.5);
  expect(cell(3)?.ch).toBe("o");
  expect(cell(1)?.haze).toBeUndefined();
  paint?.(0.68);
  expect(cell(2)?.ch).toBe("o");
  paint?.(0.9);
  expect(cell(1)?.haze).toMatchObject({ color: "smoke" });
  paint?.(undefined);
  expect(game.state.location.devices?.[20]?.position.x).toBe(1);
});

it("opens the same aiming screen for cargo without a device effect", () => {
  const game = setup(["@......"], "item.cannedFood", 2);
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const text = createTranslator("ru", ruMessages, ruLexicon);
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toContain("Shift+G — бросок");
  stack.handle({ type: "throwItem" });
  expect(term.toText()).toContain("Бросок — Банка консервов");
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "confirm" });
  expect(game.state.location.entities[1]?.inventory?.items[0]?.count).toBe(1);
  expect(itemsOnFloor(game.state.location, { x: 1, y: 0 })).toMatchObject([
    { templateId: "item.cannedFood", count: 1 },
  ]);
});

it("restores active devices from a save and expires them offscreen without duplicating the casing", () => {
  const saved = decodeSave(fixture, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { snapshot, name } = saved.value;
  const game = loadGame(snapshot, depotContent);
  expect(decodeSave(encodeSave(name, game.snapshot()), depotContent)).toEqual(saved);
  const map = game.snapshot().locations[0]!;
  catchUp(map, depotContent, 151 * second);
  catchUp(map, depotContent, 152 * second);
  expect(map.devices).toBeUndefined();
  expect(itemsOnFloor(map, { x: 2, y: 0 })).toEqual([
    { id: 3, templateId: "item.spentFlare", count: 1 },
  ]);
});

it("supplies the new items once in older warehouse saves", () => {
  const saved = createDepotGame("supplies").snapshot();
  const entry = saved.core.world!.locations[depot.id]!;
  if (entry.source.kind !== "map") {
    throw new Error("Missing depot map.");
  }
  const stock = depotTools.map(({ templateId }): ItemTemplateId => templateId);
  saved.core.world!.locations[depot.id] = {
    ...entry,
    source: {
      kind: "map",
      map: {
        ...entry.source.map,
        floorItems: entry.source.map.floorItems?.filter(
          ({ templateId }) => !stock.includes(templateId),
        ),
      },
    },
  };
  const map = saved.locations[0]!;
  for (const { id, item } of Object.values(map.entities)) {
    if (item && stock.includes(item.templateId)) {
      delete map.entities[id];
    }
  }
  const upgraded = upgradeDepotSave(saved);
  for (const tool of depotTools) {
    const location = upgraded.locations[0]!;
    expect(itemsOnFloor(location, tool.position)).toMatchObject([
      { templateId: tool.templateId, count: tool.count },
    ]);
    expect(upgraded.locations[0]!.tiles[cellIndex(tool.position, location.width)]).toBe(0);
  }
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
});

it("throws past a corner by the shoulder, the hand going out beside it", () => {
  const rows = ["........", ".....#..", "....@...", "........"];
  const game = createGame({
    content: depotContent,
    start: asciiStart(rows, legend, "location.depot"),
    seed: "corner-throw",
  });
  const item = { id: 90, templateId: "item.fragGrenade" as ItemTemplateId, count: 1 };
  const path = throwPath(depotContent, game.state.location, { x: 4, y: 2 }, { x: 7, y: 0 }, item);
  expect(path.at(-1)).toEqual({ x: 7, y: 0 });
  expect(path).not.toContainEqual({ x: 5, y: 1 });
  // With the side shut too, the throw hits the corner and falls back.
  const shut = ["........", ".....#..", "....@#..", "........"];
  const walled = createGame({
    content: depotContent,
    start: asciiStart(shut, legend, "location.depot"),
    seed: "corner-throw",
  });
  const back = throwPath(depotContent, walled.state.location, { x: 4, y: 2 }, { x: 7, y: 0 }, item);
  expect(back.at(-1)).not.toEqual({ x: 7, y: 0 });
});
