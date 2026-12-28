import { expect, it, vi } from "vitest";
import savedSoot from "../sim/save/examples/v24.json?raw";
import { depotContent } from "../content/depot";
import { basementLocation, depotWorld } from "../content/world";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { PARLEY_RECOVERY } from "../sim/commands/parley";
import { cellIndex, cellPoint } from "../sim/core/grid";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { areHostile } from "../sim/rules/relations";
import { SMOKE_DURATION } from "../sim/rules/smoke";
import { tileAt } from "../sim/rules/terrain";
import { decodeSave, encodeSave } from "../sim/save/codec";
import savedParley from "../sim/save/examples/v9.json?raw";
import savedLaboratory from "../sim/save/examples/v10.json?raw";
import { asciiStart } from "../sim/testing/scenario";
import { catchUp } from "../sim/world/catch-up";
import { prepareLocation } from "../sim/world/generate-location";
import { formatGameDate } from "../ui/game-time";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createInventoryScreen } from "../ui/screens/inventory-screen";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createSavesScreen } from "../ui/screens/saves-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import { terrainGlyph } from "../ui/screens/terrain-glyph";
import { createMarquee } from "../ui/widgets/marquee";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const text = createTranslator("ru", ruMessages, ruLexicon);
const hero = { actor: 1 } as const;
const legend = {
  ".": { tile: 0 },
  "#": { tile: 1 },
  "%": { tile: 6 },
  "@": { tile: 0, creature: "creature.courier", player: true },
  b: { tile: 0, creature: "creature.bandit" },
  c: { tile: 0, creature: "creature.cyborg" },
  s: { tile: 0, creature: "creature.settler" },
} as const;

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function arm(rows: readonly string[], launcher = false, seed = "impact") {
  const start = asciiStart(rows, legend);
  const player = start.location.entities[1]!;
  player.inventory = {
    items: [
      { id: 20, templateId: launcher ? "item.rocketLauncher" : "item.pistol", count: 1, loaded: 1 },
    ],
  };
  player.equipment = { hand: 20 };
  return createGame({ start, content: depotContent, seed, allowDevCommands: true });
}

it("uses the authored midnight and leap-day calendar in game time", () => {
  expect(formatGameDate(0, depotContent.calendar)).toEqual({
    year: 2148,
    month: 7,
    day: 20,
    time: "03:28",
  });
  const beforeLeap = { year: 2148, month: 2, day: 28, hour: 23, minute: 59 };
  expect(formatGameDate(60 * TICKS_PER_SECOND, beforeLeap, true)).toEqual({
    year: 2148,
    month: 2,
    day: 29,
    time: "00:00:00",
  });
  expect(formatGameDate(86460 * TICKS_PER_SECOND, beforeLeap)).toEqual({
    year: 2148,
    month: 3,
    day: 1,
    time: "00:00",
  });
});

it("draws a corner until the third connection becomes known", () => {
  const { location } = asciiStart(["..#.", "@.##", "..#.", "...."], legend);
  const point = { x: 2, y: 1 };
  const tile = tileAt(depotContent, location, point)!;
  expect(terrainGlyph(depotContent, location, point, tile, ({ x, y }) => x !== 2 || y !== 0)).toBe(
    "╔",
  );
  expect(terrainGlyph(depotContent, location, point, tile, () => true)).toBe("╠");
});

it("draws both sides of a two-wall corner even before seeing its branches", () => {
  const { location } = asciiStart(["..%.", "@.##", "..#.", "...."], legend);
  const point = { x: 2, y: 1 };
  const tile = tileAt(depotContent, location, point)!;
  expect(terrainGlyph(depotContent, location, point, tile, () => false)).toBe("╔");
});

it("exposes solid ground at the edge of a laboratory blast while clearing the lining", () => {
  const game = createDepotGame("lab-breach", { allowDevCommands: true });
  run(game, { ...hero, type: "dev.goto", location: basementLocation.id });
  run(game, { ...hero, type: "dev.killGroup", scope: "all" });
  run(game, { ...hero, type: "dev.give", templateId: "item.rocketLauncher", count: 1 });
  run(game, { ...hero, type: "dev.give", templateId: "item.rocket", count: 1 });
  const gun = game.state.location.entities[1]?.inventory?.items.find(
    ({ templateId }) => templateId === "item.rocketLauncher",
  );
  if (!gun) {
    throw new Error("Missing rocket launcher.");
  }
  run(game, { ...hero, type: "equip", item: gun.id, slot: "hand" });
  run(game, { ...hero, type: "reload" });
  run(game, { ...hero, type: "reload" });
  const wall = { x: 2, y: 1 };
  // The lining on the left shelters this cell from the blast.
  const ground = { x: 0, y: 0 };
  expect(tileAt(depotContent, game.state.location, wall)?.id).toBe("tile.wall");
  expect(tileAt(depotContent, game.state.location, ground)?.id).toBe("tile.solid");
  run(game, { ...hero, type: "fire", target: wall });
  expect(tileAt(depotContent, game.state.location, wall)).toMatchObject({
    id: "tile.debris",
    passable: true,
    transparent: true,
    glyph: { ch: ":" },
  });
  const rock = tileAt(depotContent, game.state.location, ground)!;
  expect(rock).toMatchObject({
    id: "tile.solid",
    passable: false,
    transparent: false,
  });
  expect(terrainGlyph(depotContent, game.state.location, ground, rock, () => true)).toBe("#");
  const legacy = game.snapshot();
  const stored = legacy.locations.find(({ id }) => id === basementLocation.id)!;
  stored.tiles[cellIndex(wall, stored.width)] = 9;
  const old = legacy.core.world!.locations[basementLocation.id]!;
  legacy.core.world!.locations[basementLocation.id] = { ...old, breachedWall: "tile.labBreach" };
  const upgraded = upgradeDepotSave(legacy);
  expect(
    tileAt(
      depotContent,
      upgraded.locations.find(({ id }) => id === stored.id)!,
      wall,
    )?.id,
  ).toBe("tile.debris");
});

it("upgrades older procedural labs to bedrock without sealing previous breaches", () => {
  const seed = "lab-migration";
  const lab = depotWorld.find(({ id }) => id === "location.lab.1")!;
  if (lab.source.kind !== "rooms" || lab.source.bedrock === undefined) {
    throw new Error("Missing laboratory bedrock.");
  }
  const { bedrock, ...oldSource } = lab.source;
  const replacement = prepareLocation(lab, depotContent, seed, 0, 100).location;
  const old = prepareLocation({ ...lab, source: oldSource }, depotContent, seed, 0, 100).location;
  expect(old.doors).toEqual(replacement.doors);
  expect(old.entities).toEqual(replacement.entities);
  const intact = replacement.tiles.indexOf(bedrock);
  const breach = replacement.tiles.indexOf(bedrock, intact + 1);
  const lining = replacement.tiles.indexOf(lab.source.wall);
  expect(Math.min(intact, breach, lining)).toBeGreaterThanOrEqual(0);
  expect(old.tiles[intact]).toBe(lab.source.wall);
  old.tiles[breach] = 9;
  old.explored[breach] = 1;
  const game = createDepotGame(seed);
  const original = game.snapshot();
  const snapshot = { ...original, locations: [...original.locations, old] };
  snapshot.core.nextId = 1000;
  snapshot.core.world!.locations[lab.id] = {
    ...lab,
    source: oldSource,
    generated: true,
    revision: 0,
    breachedWall: "tile.labBreach",
  };
  const upgraded = upgradeDepotSave(snapshot);
  expect(upgraded.core.world!.locations[lab.id]?.source).toMatchObject({ bedrock });
  const map = upgraded.locations.find(({ id }) => id === lab.id)!;
  expect(map.tiles[intact]).toBe(bedrock);
  expect(map.tiles[lining]).toBe(lab.source.wall);
  expect(map.explored[breach]).toBe(1);
  expect(tileAt(depotContent, map, cellPoint(breach, map.width))?.id).toBe("tile.debris");
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
  expect(decodeSave(encodeSave("upgraded lab", upgraded), depotContent)).toMatchObject({
    ok: true,
    value: { snapshot: upgraded },
  });
});

it("keeps blast residue red on tiles and preserves a pooled blood background", () => {
  const snapshot = arm(["............", "@...........", ".....#......"], true).snapshot();
  const map = snapshot.locations[0]!;
  const drops = cellIndex({ x: 4, y: 1 }, map.width);
  const pool = cellIndex({ x: 6, y: 1 }, map.width);
  const wall = cellIndex({ x: 5, y: 2 }, map.width);
  map.blood = {
    [drops]: { color: "blood.red", amount: 3 },
    [pool]: { color: "blood.red", amount: 5 },
    [wall]: { color: "blood.red", amount: 7 },
  };
  const game = loadGame(snapshot, depotContent, { allowDevCommands: true });
  run(game, { ...hero, type: "fire", target: { x: 5, y: 1 } });
  expect(game.state.location.blood?.[drops]).toEqual({
    color: "blood.red",
    amount: 2,
    scorched: true,
  });
  expect(game.state.location.blood?.[pool]).toMatchObject({ amount: 5 });
  run(game, { ...hero, type: "dev.advanceTime", ticks: SMOKE_DURATION });
  const term = new MemoryTerminal(80, 25);
  const screens = new ScreenStack(term, (draw) => draw());
  screens.push(createWorldScreen(screens, game, depotContent, text));
  const lines = term.toText().split("\n");
  const y = lines.findIndex((line) => line.includes("@...."));
  const x = lines[y]!.indexOf("@");
  expect(term.cellAt(x + 4, y)).toMatchObject({ fg: "bloodResidue" });
  expect(term.cellAt(x + 5, y)).toMatchObject({ fg: "soot" });
  expect(term.cellAt(x + 6, y)).toMatchObject({ fg: "danger", bg: "bloodPool" });
  expect(term.cellAt(x + 5, y + 1)).toMatchObject({ ch: ":", fg: "bloodResidue" });
  screens.handle({ type: "inspect" });
  screens.handle({ type: "pointer", kind: "move", cell: { x: x + 4, y } });
  expect(term.toText()).toMatch(/Следы запёкшейся[\s\S]*крови/u);
  screens.handle({ type: "pointer", kind: "move", cell: { x: x + 6, y } });
  expect(term.toText()).toContain("Лужа крови");
});

it("puts the save confirmation with a journal mark into the event log without pausing", () => {
  const game = arm(["@....."]);
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const screen = createWorldScreen(stack, game, depotContent, text);
  stack.push(screen);
  screen.notify("save.saved");
  const lines = term.toText().split("\n");
  const y = lines.findIndex((line) => line.includes("Игра сохранена."));
  const x = lines[y]!.indexOf("Игра сохранена.");
  expect(term.cellAt(x - 2, y)).toMatchObject({ ch: "!", fg: "action" });
  expect(screen.isAwaitingNotice()).toBe(false);
  expect(game.state.core.log.some(({ key }) => key === "save.saved")).toBe(false);
  stack.handle({ type: "move", direction: "east" });
  expect(game.state.location.entities[1]?.position).toEqual({ x: 1, y: 0 });
  stack.handle({ type: "openLog" });
  expect(term.toText()).toContain("Игра сохранена.");
});

it("applies reputation on the specific wave band that reaches an NPC", () => {
  const game = arm(["...........", ".....s.....", "@.......s..", "..........."], true);
  const bandStatus: (number | undefined)[] = [];
  const result = game.execute(
    { ...hero, type: "fire", target: { x: 5, y: 2 } },
    (_location, _ring, factions) => {
      bandStatus.push(factions?.["faction.settlers"]);
      expect(factions).toEqual(game.state.core.factions);
    },
  );
  expect(result.ok).toBe(true);
  // The attack makes an enemy, the first death adds to it, the second reaches the bottom.
  expect(bandStatus).toEqual([undefined, undefined, -90, -90, -100]);
  if (result.ok) {
    expect(result.events.filter(({ type }) => type === "reputationChanged")).toHaveLength(3);
  }
});

it("throws collectable metal from bullets and destroys a cyborg's body in the center", () => {
  const rows = [".............", "@....c.......", "............."];
  const bullet = arm(rows);
  run(bullet, { ...hero, type: "dev.setStat", attribute: "dexterity", value: 30 });
  run(bullet, { ...hero, type: "fire", target: 2 });
  expect(
    Object.values(bullet.state.location.entities).some(
      ({ item }) => item?.templateId === "item.metalScrap",
    ),
  ).toBe(true);
  const blast = arm(rows, true);
  run(blast, { ...hero, type: "dev.setHealth", target: 2, hp: 1 });
  run(blast, { ...hero, type: "fire", target: 2 });
  expect(blast.state.location.entities[2]).toBeUndefined();
  expect(blast.state.location.corpses?.[2]).toBeUndefined();
  expect(
    Object.values(blast.state.location.entities).filter(
      ({ item }) => item?.templateId === "item.warpedMetal",
    ).length,
  ).toBeGreaterThan(0);
});

it("keeps surrendered NPCs still, prevents repeat pocket loot, and remembers mercy after recovery", () => {
  const start = asciiStart(["@b....."], legend);
  const actor = start.location.entities[2]!;
  actor.combat = { morale: "surrender", victoryAwarded: true, parley: { since: 0 } };
  actor.health = { hp: 3 };
  actor.inventory = { items: [{ id: 20, templateId: "item.ammo", count: 10 }] };
  const game = createGame({ start, content: depotContent, seed: "parley", allowDevCommands: true });
  for (let i = 0; i < 4; i += 1) {
    run(game, { ...hero, type: "wait" });
  }
  expect(game.state.location.entities[2]?.position).toEqual({ x: 1, y: 0 });
  const talk = { ...hero, type: "talk", target: 2 } as const;
  const search = { ...hero, type: "dialogChoose", node: "hello", choice: "pockets" } as const;
  const leave = { ...hero, type: "endInteraction" } as const;
  run(game, talk);
  expect(game.state.core.interaction).toMatchObject({ dialogId: "dialog.surrender" });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "selectNumber", number: 1 });
  const lines = term.toText().split("\n");
  expect(lines[0]).toContain("испуган");
  const savedDialog = decodeSave(encodeSave("parley", game.snapshot()), depotContent);
  if (!savedDialog.ok) {
    throw new Error(savedDialog.reason);
  }
  const restoredTerm = new MemoryTerminal(80, 25);
  const restoredStack = new ScreenStack(restoredTerm, (draw) => draw());
  restoredStack.push(
    createWorldScreen(
      restoredStack,
      loadGame(savedDialog.value.snapshot, depotContent),
      depotContent,
      text,
    ),
  );
  expect(restoredTerm.toText()).toEqual(term.toText());
  const index = lines.findIndex((line) => line.includes("отдал вам"));
  expect(index).toBeGreaterThan(1);
  const line = lines[index]!;
  expect(term.cellAt(line.indexOf("Бандит"), index)?.fg).toBe("hostile");
  expect(term.cellAt(line.indexOf("отдал вам"), index)?.fg).toBe("dim");
  expect(term.cellAt(line.indexOf("патрон"), index)?.fg).toBe("warn");
  const remaining = game.state.location.entities[2]?.inventory?.items[0]?.count;
  expect(remaining).toBeGreaterThan(0);
  run(game, leave);
  run(game, talk);
  run(game, search);
  expect(game.state.core.interaction).toMatchObject({ nodeId: "empty" });
  expect(game.state.location.entities[2]?.inventory?.items[0]?.count).toBe(remaining);
  run(game, leave);
  const snapshot = game.snapshot();
  const departed = snapshot.core.time;
  const map = snapshot.locations[0]!;
  map.lastSimulatedAt = departed;
  snapshot.core.time = departed + PARLEY_RECOVERY;
  catchUp(map, depotContent, snapshot.core.time);
  const restored = loadGame(snapshot, depotContent, { allowDevCommands: true });
  const { entities } = restored.state.location;
  expect(entities[2]?.health?.hp).toBe(16);
  expect(areHostile(depotContent, entities[1]!, entities[2]!, restored.state.core)).toBe(false);
  run(restored, talk);
  expect(restored.state.core.interaction).toMatchObject({ dialogId: "dialog.spared" });
  expect(decodeSave(encodeSave("mercy", restored.snapshot()), depotContent).ok).toBe(true);
});

it("loads a save containing a parley and a scorched bloodstain", () => {
  const save = decodeSave(savedParley, depotContent);
  expect(save).toMatchObject({
    ok: true,
    value: {
      snapshot: {
        locations: [
          {
            blood: { 1: { scorched: true } },
            entities: { 2: { combat: { parley: { spared: true } } } },
          },
        ],
      },
    },
  });
});

it("round-trips a save with a bedrock-backed laboratory definition", () => {
  const saved = decodeSave(savedLaboratory, depotContent);
  expect(saved).toMatchObject({
    ok: true,
    value: {
      snapshot: {
        core: { world: { locations: { "location.lab.1": { source: { bedrock: 6 } } } } },
      },
    },
  });
  if (saved.ok) {
    const { name, snapshot } = saved.value;
    expect(decodeSave(encodeSave(name, snapshot), depotContent)).toEqual(saved);
  }
});

it("drops world tint on any cell an overlay repaints", () => {
  const term = new MemoryTerminal(4, 2);
  term.put(1, 1, ".", "floor");
  term.put(2, 1, ".", "floor");
  term.tint({ x: 1, y: 1, width: 2, height: 1 }, [{ color: "poisonTint", opacity: 0.11 }]);
  term.put(1, 1, "I", "text", "panel");
  term.flush();
  expect(term.cellAt(1, 1)?.layers).toBeUndefined();
  expect(term.cellAt(2, 1)?.layers).toEqual([{ color: "poisonTint", opacity: 0.11 }]);
});

it("scrolls only the selected long text and stops its animation on exit", () => {
  let update: ((n: number | undefined) => void) | undefined;
  const stop = vi.fn();
  const redraw = vi.fn();
  const marquee = createMarquee(
    redraw,
    () => true,
    (_ms, paint) => {
      update = paint;
      return stop;
    },
  );
  expect(marquee.read("abcdefghijkl", 5, false)).toBe("abcdefghijkl");
  expect(marquee.read("abcdefghijkl", 5, true)).toBe("abcde");
  update?.(0.9);
  expect(marquee.read("abcdefghijkl", 5, true)).toBe("hijkl");
  expect(redraw).toHaveBeenCalledOnce();
  marquee.stop();
  expect(stop).toHaveBeenCalledOnce();
});

it("shows automatic save names with their location and the calendar", async () => {
  const term = new MemoryTerminal(110, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const work = vi.fn(async () => undefined);
  stack.push(
    createSavesScreen(stack, text, "load", {
      list: async () => [
        {
          id: "save",
          kind: "quick",
          name: "",
          playthroughId: "p",
          createdAt: 0,
          summary: { time: 0, level: 1, location: "location.lab.basement.name", cheats: false },
        },
      ],
      save: work,
      load: work,
      delete: work,
      export: work,
      import: work,
      estimate: work,
      error: () => "",
    }),
  );
  await vi.waitFor(() => expect(term.toText()).toContain("[Быстрое] Подвал лаборатории"));
  expect(term.toText()).toContain("20 июля, 03:28");
});

it("keeps inventory labels available in their item cards without an animator", () => {
  const game = arm(["@....."]);
  const term = new MemoryTerminal(90, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(
    createInventoryScreen({
      game,
      stack,
      content: depotContent,
      text,
      submit: () => ({ ok: true, events: [] }),
    }),
  );
  expect(term.toText()).toContain("ПИСТОЛЕТ");
});

it("renders blood and soot on stairs while keeping their original symbols", () => {
  const { playerId, location } = asciiStart(["@..."], legend);
  const start = {
    playerId,
    location: {
      ...location,
      exits: {
        1: {
          kind: "down",
          position: { x: 1, y: 0 },
          destination: "lower",
          arrival: { x: 1, y: 0 },
        },
        2: { kind: "up", position: { x: 2, y: 0 }, destination: "upper", arrival: { x: 2, y: 0 } },
      },
      blood: { 1: { color: "blood.red", amount: 1 } },
      soot: { 2: true },
    },
  } as const;
  const game = createGame({ start: structuredClone(start), content: depotContent, seed: "stairs" });
  const term = new MemoryTerminal(80, 25);
  const screens = new ScreenStack(term, (draw) => draw());
  screens.push(createWorldScreen(screens, game, depotContent, text));
  const lines = term.toText().split("\n");
  const y = lines.findIndex((line) => line.includes("@><"));
  const x = lines[y]!.indexOf("@");
  expect(term.cellAt(x + 1, y)).toMatchObject({ ch: ">", fg: "danger" });
  expect(term.cellAt(x + 2, y)).toMatchObject({ ch: "<", fg: "soot" });
});

it("ends surrender on departure, keeps the NPC neutral on return, and remembers it in saves", () => {
  const game = createDepotGame("released-on-departure", { allowDevCommands: true });
  run(game, { ...hero, type: "dev.spawn", templateId: "creature.bandit", at: { x: 5, y: 6 } });
  const snapshot = game.snapshot();
  const bandit = Object.values(snapshot.locations[0]!.entities).find(
    ({ templateId, position }) =>
      templateId === "creature.bandit" && position?.x === 5 && position.y === 6,
  )!;
  bandit.combat = { morale: "surrender", parley: { since: 0 } };
  bandit.health = { hp: 3 };
  const restored = loadGame(snapshot, depotContent, { allowDevCommands: true });
  run(restored, { ...hero, type: "dev.goto", location: "location.settlement" });
  run(restored, { ...hero, type: "dev.goto", location: snapshot.core.activeLocationId });
  const released = restored.state.location.entities[bandit.id]!;
  expect(released.combat?.morale).toBeUndefined();
  expect(released.combat?.parley).toMatchObject({ spared: true });
  expect(released.health?.hp).toBe(3);
  expect(
    areHostile(depotContent, restored.state.location.entities[1]!, released, restored.state.core),
  ).toBe(false);
  expect(decodeSave(encodeSave("released", restored.snapshot()), depotContent).ok).toBe(true);
});

it("loads the version 24 example with a soot-covered fixture and a recently spared NPC", () => {
  const decoded = decodeSave(savedSoot, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, depotContent);
  expect(game.state.location.entities[2]?.combat?.parley).toEqual({ since: 0, spared: true });
  expect(game.state.location.entities[3]).toMatchObject({ object: "object.bed", soot: true });
  expect(decodeSave(encodeSave(decoded.value.name, game.snapshot()), depotContent)).toEqual(
    decoded,
  );
});
