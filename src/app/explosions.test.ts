import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { laboratoryTerrain } from "../content/facilities";
import { lightTiles } from "../content/lighting";
import { basementLocation } from "../content/world";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { cellIndex } from "../sim/core/grid";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v20.json?raw";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { replayScenario } from "../sim/testing/replay";
import type { ContentRegistry } from "../sim/templates";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createWorldScreen } from "../ui/screens/world-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const actor = 1;
const grenade = 40;
const text = createTranslator("ru", ruMessages, ruLexicon);
const legend = {
  "@": { tile: 0, creature: "creature.courier", player: true },
  ".": { tile: 0 },
  "#": { tile: 1 },
  w: { tile: 4 },
  n: { tile: 0, creature: "creature.settler" },
  r: { tile: 0, creature: "creature.rat" },
  g: { tile: 0, creature: "creature.grenadier" },
  b: { tile: 0, creature: "creature.bandit" },
} as const;
const throwAt = (x: number, y = 0) =>
  ({ type: "throw", actor, item: grenade, target: { x, y } }) as const;

function supplies(rows: readonly string[], count = 2) {
  const start = asciiStart(rows, legend);
  start.location.entities[actor]!.inventory = {
    items: [{ id: grenade, templateId: "item.fragGrenade", count }],
  };
  return start;
}

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

it.each([55, 100, 175])("fires exactly at the scheduled tick at actor speed %s", (speed) => {
  const courier = { ...depotContent.creatures["creature.courier"], speed };
  const content = {
    ...depotContent,
    creatures: { ...depotContent.creatures, "creature.courier": courier },
  };
  const create = (seed: string) =>
    createGame({
      start: supplies([".@..........."]),
      seed,
      content,
      allowDevCommands: true,
    });
  const game = create("fuse");
  const commands: Command[] = [];
  const act = (command: Command) => {
    commands.push(command);
    return run(game, command);
  };
  const thrown = act(throwAt(4));
  expect(thrown).toContainEqual(expect.objectContaining({ type: "itemThrown", fuseAt: 400 }));
  expect(Object.values(game.state.location.scheduled ?? {})).toMatchObject([
    { at: 400, position: { x: 4, y: 0 } },
  ]);
  expect(thrown.some(({ type }) => type === "explosion")).toBe(false);
  act({ type: "move", actor, direction: "west" });
  act({ type: "dev.skipTime", actor, ticks: 399 - game.state.core.time });
  expect(game.state.location.scheduled).toBeDefined();
  const encoded = decodeSave(encodeSave("armed", game.snapshot()), content);
  if (!encoded.ok) {
    throw new Error(encoded.reason);
  }
  const resumed = loadGame(encoded.value.snapshot, content, { allowDevCommands: true });
  const wait = { type: "dev.skipTime", actor, ticks: 2 } as const;
  const events = act(wait);
  expect(events).toContainEqual(expect.objectContaining({ type: "explosion", at: 400, actor }));
  expect(run(resumed, wait)).toEqual(events);
  expect(game.state.location.entities[actor]?.health?.hp).toBe(32);
  expect(game.state.location.scheduled).toBeUndefined();
  expect(stateHash(resumed.state)).toBe(stateHash(game.state));
  expect(replayScenario(create, { version: 1, seed: "fuse", commands }).hash).toBe(
    stateHash(game.state),
  );
});

it("shows the actual throw radius and the armed grenade on the world map", () => {
  const start = supplies(["@.........."]);
  start.location.lighting = "dark";
  const game = createGame({
    start,
    seed: "grenade-ui",
    content: depotContent,
  });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toContain("Запал");
  expect(term.toText()).toContain("4 с");
  stack.handle({ type: "throwItem" });
  // The aim starts just past the blast, so Enter pressed at once never hits the thrower.
  expect(term.toText()).not.toContain("заденет вас");
  stack.handle({ type: "move", direction: "west" });
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toContain("заденет вас");
  for (let step = 0; step < 3; step += 1) {
    stack.handle({ type: "move", direction: "east" });
  }
  expect(term.toText()).toContain("запал 4 с");
  expect(term.toText()).not.toContain("заденет вас");
  stack.handle({ type: "confirm" });
  expect(game.isVisible({ x: 5, y: 0 })).toBe(false);
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("@"));
  const col = term.toText().split("\n")[row]!.indexOf("@");
  expect(term.cellAt(col + 5, row)).toMatchObject({ ch: "!", fg: "warn" });
  stack.handle({ type: "pointer", kind: "move", cell: { x: col + 5, y: row } });
  expect(term.toText()).toContain("3 с до взрыва");
});

it("awards experience to the thrower when a delayed grenade kills a creature", () => {
  const start = supplies(["@....r......"]);
  start.location.entities[2]!.actor!.nextActAt = 999;
  const game = createGame({
    start,
    content: depotContent,
    seed: "grenade-xp",
    allowDevCommands: true,
  });
  run(game, throwAt(5));
  const events = run(game, { type: "dev.skipTime", actor, ticks: 300 });
  expect(events).toContainEqual(
    expect.objectContaining({ type: "actorDied", actor: 2, killer: actor, at: 400 }),
  );
  expect(game.state.location.entities[actor]?.progression?.xp).toBe(20);
  expect(game.state.core.statistics).toMatchObject({
    kills: { "creature.rat": 1 },
    strongestHit: { cause: { kind: "blast", explosive: "item.fragGrenade" } },
  });
});

it("triggers every barrel at most once in a ring when the first gets shot", () => {
  const start = asciiStart(["..............", "@.............", ".............."], legend);
  start.location.entities[actor]!.inventory = {
    items: [{ id: 20, templateId: "item.pistol", count: 1, loaded: 2 }],
  };
  start.location.entities[actor]!.equipment = { hand: 20 };
  const barrels = [
    { x: 6, y: 1 },
    { x: 7, y: 1 },
    { x: 7, y: 2 },
    { x: 6, y: 2 },
  ];
  for (const [index, position] of barrels.entries()) {
    const id = 21 + index;
    start.location.entities[id] = { id, position, object: "object.explosiveBarrel" };
  }
  const pistol = depotContent.items["item.pistol"];
  const content: ContentRegistry = {
    ...depotContent,
    items: {
      ...depotContent.items,
      "item.pistol": { ...pistol, weapon: { ...pistol.weapon, dice: [8, 1] } },
    },
  };
  const game = createGame({ start, content, seed: "ring-of-barrels" });
  const events = run(game, { type: "fire", actor, target: { x: 8, y: 1 } });
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "shotFired",
      impact: { kind: "object", position: barrels[0], target: 21 },
    }),
  );
  const centers = events.flatMap((event) => (event.type === "explosion" ? [event.center] : []));
  expect(centers).toHaveLength(4);
  expect(centers).toEqual(expect.arrayContaining(barrels));
  expect(Object.values(game.state.location.entities).filter(({ object }) => object)).toEqual([]);

  const animated = createGame({ start, content, seed: "ring-of-barrels" });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let paint: ((progress: number | undefined) => void) | undefined;
  stack.push(
    createWorldScreen(stack, animated, content, text, {
      animateBlast(frame, clips) {
        expect(clips).toBe(5);
        paint = frame;
      },
    }),
  );
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("@"));
  const x = rows[y]!.indexOf("@");
  stack.handle({ type: "aimShot" });
  stack.handle({ type: "pointer", kind: "click", cell: { x: x + 8, y } });
  stack.handle({ type: "confirm" });
  expect(paint).toBeDefined();
  for (const [index, center] of centers.entries()) {
    paint?.((index + 1.04) / 5);
    expect(
      term.cellAt(x + center.x, y + center.y - 1),
      `blast ${index + 1} at ${center.x},${center.y}`,
    ).toMatchObject({ ch: expect.stringMatching(/[█▓]/u), fg: "hero" });
  }
  paint?.(undefined);
});

it("shields the far side for the current blast, then opens the path through the weak wall", () => {
  const start = asciiStart(["@...wr......"], legend);
  const game = createGame({
    start,
    content: depotContent,
    seed: "shielding",
    allowDevCommands: true,
  });
  const blast = run(game, {
    type: "dev.boom",
    actor,
    position: { x: 2, y: 0 },
    radius: 4,
    damage: 25,
  });
  expect(blast).toContainEqual(
    expect.objectContaining({ type: "terrainDestroyed", position: { x: 4, y: 0 } }),
  );
  expect(blast.some((event) => event.type === "blastDamage" && event.subject.id === 2)).toBe(false);
  expect(game.isVisible({ x: 5, y: 0 })).toBe(false);
  const snapshot = game.snapshot();
  delete snapshot.locations[0]!.smoke;
  const clear = loadGame(snapshot, depotContent);
  expect(clear.state.location.tiles[4]).toBe(5);
  expect(clear.isVisible({ x: 5, y: 0 })).toBe(true);
});

it("clears a laboratory cave-in but leaves the surrounding bedrock boundary intact", () => {
  const { boundary, caveIn } = laboratoryTerrain;
  const start = asciiStart(["BBBBBBB", "B@....B", "B..C.BB", "B....BB", "BBBBBBB"], {
    ...legend,
    B: { tile: boundary },
    C: { tile: caveIn },
  });
  const game = createGame({
    start,
    content: depotContent,
    seed: "sealed-edge",
    allowDevCommands: true,
  });
  const blast = run(game, {
    type: "dev.boom",
    actor,
    position: { x: 4, y: 2 },
    radius: 4,
    damage: 100,
  });
  const { location } = game.state;
  expect(blast.filter(({ type }) => type === "terrainDestroyed")).toEqual([
    expect.objectContaining({ position: { x: 3, y: 2 } }),
  ]);
  expect(location.tiles[cellIndex({ x: 3, y: 2 }, location.width)]).toBe(5);
  expect(location.tiles[cellIndex({ x: 5, y: 2 }, location.width)]).toBe(boundary);
  expect(location.tiles[cellIndex({ x: 6, y: 2 }, location.width)]).toBe(boundary);
});

it("moves a nearby NPC out of the blast before a full fuse burns down", () => {
  const start = supplies(["@....n.........."]);
  const game = createGame({
    start,
    content: depotContent,
    seed: "grenade-avoidance",
    allowDevCommands: true,
  });
  run(game, throwAt(5));
  const events = run(game, { type: "dev.advanceTime", actor, ticks: 300 });
  expect(game.state.location.entities[2]?.health?.hp).toBe(12);
  expect(events).toContainEqual(expect.objectContaining({ type: "explosion", at: 400 }));
  expect(events.some((event) => event.type === "blastDamage" && event.subject.id === 2)).toBe(
    false,
  );
});

it("lets a grenadier throw from a safe distance and forbids a throw near an ally or itself", () => {
  const tries = (row: string) => {
    const game = createGame({
      start: asciiStart([row], legend),
      content: depotContent,
      seed: "grenadier",
    });
    return Array.from({ length: 2 }, () => run(game, { type: "wait", actor })).flat();
  };
  expect(tries("g.....@...")).toContainEqual(
    expect.objectContaining({ type: "itemThrown", actor: 2, item: "item.fragGrenade" }),
  );
  expect(tries("g....b@...").some(({ type }) => type === "itemThrown")).toBe(false);
  expect(tries("g.@.......").some(({ type }) => type === "itemThrown")).toBe(false);
});

it("lets a map trigger explode at an authored point", () => {
  const start = asciiStart(["@........."], legend);
  start.location.entities[2] = {
    id: 2,
    position: { x: 6, y: 0 },
    item: { id: 2, templateId: "item.staffBadge", count: 1 },
  };
  const location = {
    ...start.location,
    triggers: [
      {
        id: "test.trap",
        on: { type: "enterCell", position: { x: 1, y: 0 }, playerOnly: true },
        do: [
          {
            type: "explode",
            position: { x: 6, y: 0 },
            blast: { radius: 2, damage: 10, force: 0, edgePercent: 75, terrainDamage: 0 },
          },
        ],
      },
    ],
  } as const;
  const game = createGame({ start: { ...start, location }, content: depotContent, seed: "trap" });
  expect(run(game, { type: "move", actor, direction: "east" })).toContainEqual(
    expect.objectContaining({ type: "explosion", center: { x: 6, y: 0 } }),
  );
  expect(game.state.location.entities[2]?.item?.charred).toBe(true);
  const saved = decodeSave(encodeSave("scorched", game.snapshot()), depotContent);
  expect(saved.ok && saved.value.snapshot.locations[0]?.entities[2]?.item?.charred).toBe(true);
});

it("resolves a fuse after leaving the location and preserves the breach on return", () => {
  const game = createDepotGame("left-fuse", { allowDevCommands: true });
  run(game, { type: "dev.goto", actor, location: basementLocation.id });
  run(game, { type: "dev.setInvulnerable", actor, enabled: true });
  run(game, { type: "dev.give", actor, templateId: "item.fragGrenade", count: 1 });
  const item = game.state.location.entities[actor]!.inventory!.items.find(
    ({ templateId }) => templateId === "item.fragGrenade",
  )!;
  run(game, { type: "dev.teleport", actor, to: { x: 20, y: 6 } });
  const armedAt = game.state.core.time;
  run(game, { type: "throw", actor, item: item.id, target: { x: 20, y: 5 } });
  const cacheWall = cellIndex({ x: 20, y: 4 }, game.state.location.width);
  expect(game.state.location.tiles[cacheWall]).toBe(4);
  run(game, { type: "dev.goto", actor, location: "location.depot" });
  const events = run(game, {
    type: "dev.skipTime",
    actor,
    ticks: 401 - (game.state.core.time - armedAt),
  });
  expect(events).toContainEqual(
    expect.objectContaining({ type: "explosion", at: armedAt + 400, actor }),
  );
  expect(game.state.location.soot).toBeUndefined();
  const stored = game.snapshot();
  const saved = decodeSave(encodeSave("distant explosion", stored), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const resumed = loadGame(saved.value.snapshot, depotContent, { allowDevCommands: true });
  run(resumed, { type: "dev.goto", actor, location: basementLocation.id });
  expect(resumed.state.location.tiles[cacheWall]).toBe(5);
  expect(resumed.state.location.scheduled).toBeUndefined();
});

it("upgrades a visited basement once and preserves a wall changed by the player", () => {
  const game = createDepotGame("barrel-migration", { allowDevCommands: true });
  run(game, { type: "dev.goto", actor, location: basementLocation.id });
  const snapshot = game.snapshot();
  const world = snapshot.core.world!;
  const entry = world.locations[basementLocation.id]!;
  if (entry.source.kind !== "map") {
    throw new Error("Expected a basement map.");
  }
  const map = snapshot.locations.find(({ id }) => id === entry.id)!;
  const old = entry.source.map;
  const areas = old.areas.filter(({ y, x }) => x < 18 || y > 4);
  world.locations[entry.id] = {
    ...entry,
    source: {
      kind: "map",
      map: {
        ...old,
        areas,
        objects: old.objects?.filter(({ templateId }) => templateId !== "object.explosiveBarrel"),
        features: old.features.filter(({ tile }) => tile !== 4),
        floorItems: [],
      },
    },
  };
  for (const entity of Object.values(map.entities)) {
    if (
      entity.object === "object.explosiveBarrel" ||
      entity.item?.templateId === "item.fragGrenade"
    ) {
      delete map.entities[entity.id];
    }
  }
  const changed = cellIndex({ x: 19, y: 4 }, map.width);
  const weak = cellIndex({ x: 20, y: 4 }, map.width);
  map.tiles[changed] = 5;
  map.tiles[weak] = 0;
  const upgraded = upgradeDepotSave(snapshot);
  const result = upgraded.locations.find(({ id }) => id === entry.id)!;
  expect(result.tiles[changed]).toBe(5);
  expect(result.tiles[weak]).toBe(4);
  expect(result.tiles).not.toContain(lightTiles.whiteLamp);
  expect(
    Object.values(result.entities).filter(({ object }) => object === "object.explosiveBarrel"),
  ).toHaveLength(3);
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
});

it("accepts the save fixture and rejects a fuse whose tick has already passed", () => {
  const saved = decodeSave(fixture, depotContent);
  expect(saved.ok).toBe(true);
  expect(decodeSave(fixture.replace('"at": 400', '"at": 100'), depotContent).ok).toBe(false);
});

it.each([
  { map: "@...", strength: 6, pushed: true },
  { map: "@...", strength: 5, reason: "command.pushHeavy" },
  { map: "@.#.", strength: 6, reason: "command.pushBlocked" },
])(
  "requires space and strength to push a barrel ($strength, $map)",
  ({ map, strength, pushed, reason }) => {
    const start = asciiStart([map], legend);
    start.location.entities[1]!.stats = { strength };
    const barrel = {
      id: 2,
      position: { x: 1, y: 0 },
      object: "object.explosiveBarrel",
      health: { hp: 6 },
    } as const;
    start.location.entities[2] = barrel;
    const game = createGame({ start, content: depotContent, seed: "push-barrel" });
    const before = game.snapshot();
    const result = game.execute({ type: "move", actor, direction: "east" });
    if (pushed) {
      expect(result).toMatchObject({
        ok: true,
        events: expect.arrayContaining([expect.objectContaining({ type: "objectPushed" })]),
      });
      expect(game.state.location.entities[1]?.position).toEqual({ x: 1, y: 0 });
      expect(game.state.location.entities[2]?.position).toEqual({ x: 2, y: 0 });
      expect(decodeSave(encodeSave("moved barrel", game.snapshot()), depotContent).ok).toBe(true);
    } else {
      expect(result).toMatchObject({ ok: false, reason });
      expect(game.snapshot()).toEqual(before);
    }
  },
);

it("covers a surviving crate with soot and leaves the campfire clean", () => {
  const start = supplies(["............", ".@..........", "............"]);
  const fire = { x: 6, y: 1 };
  start.location.tiles[cellIndex(fire, start.location.width)] = lightTiles.fire;
  start.location.entities[2] = { id: 2, object: "object.labChest", position: { x: 6, y: 0 } };
  const game = createGame({
    start,
    content: depotContent,
    seed: "fire-and-soot",
    allowDevCommands: true,
  });
  run(game, throwAt(5, 1));
  run(game, { actor, type: "dev.advanceTime", ticks: 6000 });
  expect(game.state.location.entities[2]?.soot).toBe(true);
  expect(game.state.location.soot?.[cellIndex(fire, start.location.width)]).toBeUndefined();
  expect(decodeSave(encodeSave("scorched crate", game.snapshot()), depotContent).ok).toBe(true);
});
