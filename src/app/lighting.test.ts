import { WEATHER_OVERRIDE } from "../sim/world/weather";
import { expect, it, vi } from "vitest";
import { depotContent } from "../content/depot";
import { lightTiles } from "../content/lighting";
import { settlementFireRoom } from "../content/world";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import type { DebugMessage } from "../sim/core/diagnostics";
import { cellIndex } from "../sim/core/grid";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import * as fov from "../sim/rules/field-of-view";
import {
  invalidateLighting,
  lightField,
  lightTone,
  nearCampfire,
  surfaceGlow,
  surfaceLight,
} from "../sim/rules/light";
import type { Lighting } from "../sim/rules/light";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v17.json?raw";
import wallFixture from "../sim/save/examples/v18.json?raw";
import roomFixture from "../sim/save/examples/v35.json?raw";
import { bloodFacing } from "../sim/state/blood";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { buildLocation } from "../sim/world/build-location";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { fixtureLight, fluorescentStart } from "../ui/fixture-light";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const actor = 1;
const player = { actor } as const;
const text = createTranslator("ru", ruMessages, ruLexicon);
const legend = {
  "@": { tile: 0, creature: "creature.courier", player: true },
  ".": { tile: 0 },
  "#": { tile: 1 },
  L: { tile: lightTiles.lamp },
  W: { tile: lightTiles.whiteLamp },
  F: { tile: lightTiles.fire },
  P: { tile: lightTiles.psi },
  "+": { tile: 7 },
  b: { tile: 0, creature: "creature.bandit" },
  r: { tile: 0, creature: "creature.rat" },
  c: { tile: 0, creature: "creature.cat" },
} as const;

function map(rows: readonly string[], lighting: Lighting = "dark") {
  const start = asciiStart(rows, legend);
  start.location.lighting = lighting;
  return start;
}

it("halves a cast shadow for each light with a clear path to it", () => {
  const start = map([".........", ".........", ".F.@.....", ".........", "........."]);
  const at = cellIndex({ x: 5, y: 2 }, 9);
  const shade = () =>
    lightField(depotContent, start.location, 0, undefined, undefined, undefined, () => 1).shadow![
      at
    ]!;
  const first = shade();
  expect(first).toBeGreaterThan(0.1);
  start.location.entities[2] = {
    id: 2,
    position: { x: 6, y: 1 },
    lightSource: { radius: 5, intensity: 100, kind: "fire" },
  };
  expect(shade()).toBeCloseTo(first / 2);
  start.location.entities[3] = {
    id: 3,
    position: { x: 5, y: 4 },
    lightSource: { radius: 5, intensity: 100, kind: "fire" },
  };
  expect(shade()).toBeCloseTo(first / 4);
  expect(lightField(depotContent, start.location, 0).shadow).toBeUndefined();
});

it.each(["L", "W", "F"])("casts a shadow behind an NPC lit by %s", (source) => {
  const start = map([".........", ".........", `.${source}.r.....`, ".........", "........@"]);
  const at = cellIndex({ x: 4, y: 2 }, 9);
  const shade = () =>
    lightField(depotContent, start.location, 0, undefined, undefined, undefined, () => 1).shadow![
      at
    ];
  expect(shade()).toBeGreaterThan(0);
  delete start.location.entities[2];
  expect(shade()).toBe(0);
});

it("throws the light of a blast along the open ways only", () => {
  const { location } = map([
    "...........",
    "...........",
    "....r#.....",
    "...........",
    "@..........",
  ]);
  const at = (x: number, y: number) => cellIndex({ x, y }, location.width);
  const flash = { point: { x: 2, y: 2 }, radius: 12, intensity: 100 };
  const dark = lightField(depotContent, location, 0, undefined, undefined, undefined, () => 1);
  const lit = lightField(
    depotContent,
    location,
    0,
    undefined,
    undefined,
    undefined,
    () => 1,
    flash,
  );
  expect(dark.glow[at(3, 1)]).toBe(0);
  expect(lit.glow[at(3, 1)]).toBeGreaterThan(0);
  expect(lit.kind[at(3, 1)]).toBe(lightTone.blast);
  // Behind the wall it stays dark, and the rat in front of it throws a shadow.
  expect(lit.glow[at(8, 2)]).toBe(0);
  expect(lit.glow[at(8, 0)]).toBeGreaterThan(0);
});

it("brightens terminal light and deepens its cast shadow", () => {
  const { location } = map([".........", "...r.....", "........@"]);
  const position = { x: 1, y: 1 };
  const nearby = cellIndex({ x: 2, y: 1 }, location.width);
  const behind = cellIndex({ x: 4, y: 1 }, location.width);
  const source = depotContent.lighting.terminal;
  const field = () =>
    lightField(depotContent, location, 0, undefined, undefined, undefined, () => 1);
  location.entities[3] = { id: 3, position, lightSource: source };
  const standard = field();
  location.entities[3] = {
    id: 3,
    position,
    terminal: "terminal.warehouse",
    powered: { circuit: "work" },
  };
  location.power = { work: true };
  const terminal = field();
  expect(terminal.kind[nearby]).toBe(lightTone.terminal);
  expect(terminal.glow[nearby]).toBe(Math.min(100, standard.glow[nearby]! * 2));
  expect(terminal.shadow![behind]).toBeCloseTo(standard.shadow![behind]! * 1.5);
  location.power.work = false;
  expect(field().glow[nearby]).toBe(0);
  expect(field().shadow![behind]).toBe(0);
});

it("briefly blinks a visible lamp and turns the whole fluorescent light on or off", () => {
  const point = { x: 0, y: 0 };
  expect(fixtureLight(point, lightTone.warm, false, 0.332)).toBeLessThan(0.5);
  expect(fixtureLight(point, lightTone.warm, true, 0.332)).toBe(1);
  expect(fixtureLight(point, lightTone.warm, false, 0.44)).toBe(1);
  expect([0, 0.22, 0.44, 0.6, 0.7, 1].map(fluorescentStart)).toEqual([0, 1, 0, 1, 0, 1]);
});

it("dims the marked lamp itself for a brief flash without spending a turn", () => {
  const game = createGame({ start: map(["@L..."]), content: depotContent, seed: "lamp-blink" });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let flicker: ((progress: number) => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      animateFire(paint) {
        flicker = paint;
        return () => {
          flicker = undefined;
        };
      },
    }),
  );
  const rows = term.toText().split("\n");
  const y = rows.findIndex((line) => line.includes("@"));
  const x = rows[y]!.indexOf("@") + 1;
  expect(term.cellAt(x, y)?.opacity).toBeUndefined();
  const time = game.state.core.time;
  flicker?.(0.5995);
  expect(term.cellAt(x, y)?.opacity).toBeCloseTo(0.18);
  expect(game.state.core.time).toBe(time);
});

it("gives only the powered block dim ambient light, including its side of shared walls", () => {
  const start = map(["@..........", "######.####", "..........."]);
  const { location } = start;
  const room = (id: number, zone: string, from: number, length: number) => ({
    id,
    zone,
    role: "office",
    cells: Array.from({ length }, (_, i) => from + i),
    doors: [],
    score: 0,
  });
  const rooms = [
    room(0, "work", 0, 4),
    room(1, "work", 4, 4),
    room(2, "living", 8, 3),
    room(3, "living", 22, 11),
  ];
  const byCell = new Uint16Array(location.tiles.length);
  for (const block of rooms) {
    for (const cell of block.cells) {
      byCell[cell] = block.id + 1;
    }
  }
  location.facility = {
    id: "research",
    rooms,
    byCell,
    signs: {},
    lamps: {},
    revealed: {},
    spoken: {},
  };
  location.power = { work: false, living: false };
  location.entities[2] = { id: 2, position: { x: 1, y: 0 }, controls: { circuit: "work" } };
  const hero = location.entities[1]!;
  hero.inventory = { items: [{ id: 20, templateId: "item.flashlight", count: 1 }] };
  hero.equipment = { light: 20 };
  const game = createGame({ start, content: depotContent, seed: "block-light" });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const target = { x: 4, y: 0 };
  const wall = { x: 4, y: 1 };
  expect(game.isVisible(target)).toBe(false);
  const toggle = () => run(game, { type: "interact", ...player, target: 2 });
  toggle();
  stack.requestRender();
  expect(game.isVisible(target)).toBe(true);
  expect(game.isVisible({ x: 7, y: 0 })).toBe(true);
  expect(game.isVisible({ x: 8, y: 0 })).toBe(false);
  const light = lightField(depotContent, game.state.location, game.state.core.time);
  expect(surfaceLight(location, light, wall, target).level).toBeGreaterThan(0);
  expect(surfaceLight(location, light, wall, { x: 4, y: 2 }).level).toBe(0);
  const rows = term.toText().split("\n");
  const y = rows.findIndex((line) => line.includes("@"));
  const x = rows[y]!.indexOf("@") + target.x;
  const brightness = () => term.cellAt(x, y)?.opacity ?? 1;
  const dim = brightness();
  const level = game.lightLevel(target);
  stack.handle({ type: "toggleLight" });
  expect(game.lightLevel(target)).toBeGreaterThan(level);
  expect(brightness()).toBeGreaterThan(dim);
  stack.handle({ type: "toggleLight" });
  toggle();
  expect(game.isVisible(target)).toBe(false);
  expect(game.lightLevel(target)).toBe(0);
});

it("uses both the series switch and room supply and saves the new light setting", () => {
  const decoded = decodeSave(roomFixture, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, depotContent);
  const lamp = { x: 6, y: 1 };
  const kind = () =>
    lightField(depotContent, game.state.location, game.state.core.time).kind[
      cellIndex(lamp, game.state.location.width)
    ];
  expect(kind()).not.toBe(lightTone.white);
  run(game, { type: "interact", ...player, target: 3 });
  expect(kind()).toBe(lightTone.white);
  const next = decodeSave(encodeSave("Lit room", game.snapshot()), depotContent);
  expect(next).toMatchObject({ ok: true, value: { snapshot: game.snapshot() } });

  const dark = decoded.value.snapshot;
  dark.locations[0]!.power!["deck"] = false;
  const restored = loadGame(dark, depotContent);
  expect(restored.execute({ type: "interact", ...player, target: 3 })).toMatchObject({
    ok: false,
    reason: "command.lightNoPower",
  });
  expect(restored.state.location.power?.["light.room.0"]).toBe(false);
});

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

it("recalculates wall and door shadows only when the geometry changes", () => {
  const start = map(["#########", "@.L.+....", "#########"]);
  start.location.doors = {
    [cellIndex({ x: 4, y: 1 }, start.location.width)]: { open: false, closedTile: 7, openTile: 8 },
  };
  const game = createGame({
    start,
    content: depotContent,
    seed: "shadows",
    allowDevCommands: true,
  });
  const light = (x: number, y = 1) => game.lightLevel({ x, y });
  expect(light(2)).toBe(100);
  expect(light(3)).toBeLessThan(light(2));
  expect(light(2, 0)).toBeGreaterThan(0);
  expect(light(5)).toBe(0);
  run(game, { type: "dev.teleport", ...player, to: { x: 3, y: 1 } });
  run(game, { type: "openDoor", ...player, target: { x: 4, y: 1 } });
  expect(light(5)).toBeGreaterThan(0);
  expect(light(6)).toBeLessThan(light(5));
  run(game, { type: "closeDoor", ...player, target: { x: 4, y: 1 } });
  expect(light(5)).toBe(0);
});

it("takes the strongest source, retains its kind and lets dense smoke attenuate the beam", () => {
  const level = (rows: string, x: number) =>
    lightField(depotContent, map([rows]).location, 0).levels[x]!;
  const start = map(["@.L.....P......."]);
  const combined = lightField(depotContent, start.location, 0);
  for (let x = 0; x < start.location.width; x += 1) {
    expect(combined.levels[x]).toBe(
      Math.max(level("@.L.............", x), level("@.......P.......", x)),
    );
  }
  expect(combined.kind[8]).toBe(lightTone.psi);
  expect(combined.kind[2]).toBe(lightTone.warm);
  const smoky = map(["@.L............."]);
  smoky.location.smoke = { 4: { until: 6000, density: 100 }, 5: { until: 6000, density: 100 } };
  const smoke = lightField(depotContent, smoky.location, 0);
  expect(smoke.levels[7]).toBe(0);
  expect(smoke.levels[1]).toBe(level("@.L.............", 1));
});

it("retains static projections when a carried source moves and stays within the performance budget", () => {
  const start = map(["@.L..........."]);
  start.location.entities[2] = {
    id: 2,
    position: { x: 7, y: 0 },
    lightSource: { radius: 3, intensity: 75 },
  };
  const cast = vi.spyOn(fov, "fieldOfView");
  try {
    const first = lightField(depotContent, start.location, 0);
    expect(cast).toHaveBeenCalledTimes(2);
    start.location.entities[2]!.position = { x: 10, y: 0 };
    const second = lightField(depotContent, start.location, 1);
    expect(second.levels[10]).toBe(75);
    expect(first.levels[10]).toBeLessThan(second.levels[10]!);
    expect(cast).toHaveBeenCalledTimes(3);
    invalidateLighting(start.location);
    lightField(depotContent, start.location, 1);
    expect(cast).toHaveBeenCalledTimes(5);
  } finally {
    cast.mockRestore();
  }
  const rows = Array.from({ length: 120 }, (_, y) =>
    Array.from({ length: 160 }, (_, x) =>
      x === 0 && y === 0 ? "@" : y % 15 === 7 && x % 20 === 10 ? "L" : ".",
    ).join(""),
  );
  const big = map(rows).location;
  const began = performance.now();
  const result = lightField(depotContent, big, 0);
  expect(performance.now() - began).toBeLessThan(1000);
  expect(result.levels).toBeInstanceOf(Uint8Array);
  expect(result.levels[7 * 160 + 10]).toBe(100);
});

it("uses daylight outdoors and turns on night-only sources at dusk", () => {
  const start = map(["@................."], "outdoor");
  start.location.entities[2] = {
    id: 2,
    position: { x: 7, y: 0 },
    lightSource: { radius: 3, intensity: 75, nightOnly: true },
  };
  const game = createGame({
    start,
    content: depotContent,
    seed: "daylight",
    allowDevCommands: true,
  });
  const light = (x: number) => game.lightLevel({ x, y: 0 });
  expect(light(0)).toBe(0);
  expect(light(7)).toBe(75);
  run(game, { type: "dev.setTime", ...player, minute: 12 * 60 });
  // The usual closed sky takes a little of the daylight away.
  expect(light(0)).toBe(86);
  run(game, { type: "dev.setFlag", ...player, key: WEATHER_OVERRIDE, value: "clear" });
  expect(light(0)).toBe(100);
  expect(light(17)).toBe(100);
  expect(lightField(depotContent, game.state.location, game.state.core.time).glow[7]).toBe(0);
});

it("distinguishes adjacent details, outlines, anonymous silhouettes and things beyond recognition", () => {
  const start = map(["..............", "@..r.....c....", ".....#........"], "outdoor");
  const hero = start.location.entities[1]!;
  hero.inventory = { items: [{ id: 40, templateId: "item.flashlight", count: 1 }] };
  hero.equipment = { light: 40 };
  for (const [id, x] of [
    [20, 1],
    [21, 4],
  ] as const) {
    start.location.entities[id] = {
      id,
      position: { x, y: 1 },
      item: { id, templateId: "item.cannedFood", count: 1 },
    };
  }
  const game = createGame({
    start,
    content: depotContent,
    seed: "anonymous",
    allowDevCommands: true,
  });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text, { dev: true }));
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("@"));
  const col = term.toText().split("\n")[row]!.indexOf("@");
  const color = (x: number, y = 0) => {
    const cell = term.cellAt(col + x, row + y);
    return { glyph: cell?.ch, tone: cell?.fg, glows: cell?.layers?.map(({ color }) => color) };
  };
  expect(color(1)).toMatchObject({ glyph: "%", tone: "item" });
  expect(color(4).glyph).toBeUndefined();
  expect(color(5, 1)).toMatchObject({ glyph: "■", tone: "faint" });
  expect(game.visibilityAt({ x: 9, y: 1 })).toBe("unseen");
  expect(game.silhouetteAt({ x: 9, y: 1 })).toBeUndefined();
  expect(game.state.location.explored[cellIndex({ x: 4, y: 1 }, start.location.width)]).toBe(0);
  expect([color(3), color(9)]).toMatchSnapshot("silhouette and unseen actor");
  stack.handle({ type: "pointer", kind: "move", cell: { x: col + 3, y: row } });
  expect(term.toText()).toContain("Кто-то в темноте");
  expect(term.toText()).not.toMatch(/Крыса|ID 2/u);
  run(game, { type: "dev.fullbright", ...player, enabled: true });
  stack.requestRender();
  expect(term.toText()).toContain("Крыса");
  stack.handle({ type: "pointer", kind: "leave" });
  expect([color(3), color(9)]).toMatchSnapshot("identified actors");
  run(game, { type: "dev.fullbright", ...player, enabled: false });
  stack.handle({ type: "toggleLight" });
  expect(term.toText()).toContain("Фонарь вкл.");
  expect(game.isVisible({ x: 4, y: 1 })).toBe(true);
  expect(color(4).glows).toBeUndefined();
});

it("still sees distant lights in a dark dungeon and reveals actual terrain in dev mode", () => {
  const start = map(["@...........W.", "....#....+...."]);
  const game = createGame({
    start,
    content: depotContent,
    seed: "dark-reveal",
    allowDevCommands: true,
  });
  expect(game.isVisible({ x: 1, y: 0 })).toBe(true);
  expect(game.visibilityAt({ x: 2, y: 0 })).toBe("unseen");
  expect(game.isVisible({ x: 12, y: 0 })).toBe(true);
  expect(game.state.location.explored[18]).toBe(0);
  run(game, { type: "dev.reveal", ...player });
  expect(game.state.location.explored[18]).toBe(1);
  expect(game.state.location.rememberedTiles?.[18]).toBe(1);
  expect(game.state.location.rememberedTiles?.[23]).toBe(7);
  expect(game.visibilityAt({ x: 4, y: 1 })).toBe("unseen");
});

it("shows wall lighting only on the faces receiving it, even when differently colored sources overlap", () => {
  const wall = { x: 3, y: 0 };
  const fromWest = { x: 0, y: 0 };
  const fromEast = { x: 4, y: 0 };
  const single = map(["@.L#....."]).location;
  const light = lightField(depotContent, single, 0);
  expect(surfaceLight(single, light, wall, fromWest)).toMatchObject({ kind: lightTone.warm });
  expect(surfaceLight(single, light, wall, fromEast).glow).toBe(0);
  const mixed = map(["@.L#..P.."]).location;
  const both = lightField(depotContent, mixed, 0);
  expect(surfaceLight(mixed, both, wall, fromWest).kind).toBe(lightTone.warm);
  expect(surfaceLight(mixed, both, wall, fromEast).kind).toBe(lightTone.psi);
  const tinted = lightField(depotContent, mixed, 0, undefined, undefined, undefined, (_, kind) =>
    kind === lightTone.warm ? { glowScale: 0.5 } : 1,
  );
  expect(surfaceLight(mixed, tinted, wall, fromWest)).toEqual({
    ...surfaceLight(mixed, both, wall, fromWest),
    glowScale: 0.5,
  });
  expect(surfaceLight(mixed, tinted, wall, fromEast)).toEqual(
    surfaceLight(mixed, both, wall, fromEast),
  );
});

it("keeps light on the side of a wall or a door where both the lamp and the eye are", () => {
  // The lamp stands in the middle room; the wall line goes through the middle of its cells.
  const start = map([
    "@..........",
    ".####+####.",
    ".#...L...#.",
    ".#.......+.",
    ".####.####.",
    "...........",
  ]);
  const { location } = start;
  const index = 5 + location.width;
  location.doors = { [index]: { open: false, closedTile: 7, openTile: 8 } };
  let light = lightField(depotContent, location, 0);
  const lit = (x: number, y: number, eye: { x: number; y: number }) =>
    surfaceGlow(location, light, { x, y }, eye).map(({ quarters }) => quarters);
  const inside = { x: 4, y: 3 };
  const [northWest, northEast, southEast, southWest] = [1, 2, 4, 8];
  expect(lit(3, 1, inside)).toEqual([southWest | southEast]);
  expect(lit(5, 1, inside)).toEqual([southWest | southEast]);
  expect(lit(1, 3, inside)).toEqual([northEast | southEast]);
  expect(lit(9, 3, inside)).toEqual([northWest | southWest]);
  // Only the inner quarter of a corner belongs to the room.
  expect(lit(1, 1, inside)).toEqual([southEast]);
  expect(lit(9, 1, inside)).toEqual([southWest]);
  // A long look along the wall still sees its lit side.
  expect(lit(8, 1, { x: 2, y: 2 })).toEqual([southWest | southEast]);
  for (const outside of [
    { x: 3, y: 0 },
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ]) {
    expect(lit(3, 1, outside)).toEqual([]);
    expect(lit(5, 1, outside)).toEqual([]);
    expect(lit(1, 1, outside)).toEqual([]);
  }
  // The floor is not divided.
  expect(lit(4, 2, inside)).toEqual([undefined]);

  // An open door is lit as a whole from both sides, the frame next to it is not.
  location.doors[index]!.open = true;
  location.tiles[index] = 8;
  invalidateLighting(location);
  light = lightField(depotContent, location, 0);
  expect(lit(5, 1, inside)).toEqual([undefined]);
  expect(lit(5, 1, { x: 5, y: 0 })).toEqual([undefined]);
  expect(lit(4, 1, { x: 7, y: 3 })).toEqual([southWest | southEast]);
});

it("brightens terrain with a white lamp and preserves colored sources when the flashlight is on", () => {
  const start = map(["@..W#....", "....L...."]);
  const hero = start.location.entities[1]!;
  hero.inventory = { items: [{ id: 20, templateId: "item.flashlight", count: 1 }] };
  hero.equipment = { light: 20 };
  const game = createGame({ start, content: depotContent, seed: "light-colors" });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("@"));
  const col = term.toText().split("\n")[row]!.indexOf("@");
  expect(term.cellAt(col + 2, row)).toMatchObject({ ch: ".", fg: "whiteLight" });
  expect(term.cellAt(col + 2, row)?.layers).toBeUndefined();
  expect(term.cellAt(col + 3, row)).toMatchObject({ ch: ".", fg: "whiteLight", bg: "background" });
  stack.handle({ type: "pointer", kind: "move", cell: { x: col + 3, y: row } });
  expect(term.toText().split("\n")[term.rows - 4]?.slice(1, -1).trim()).toBe("");
  expect(term.cellAt(col + 4, row)).toMatchObject({ ch: "■", fg: "whiteLight" });
  const lamp = () => term.cellAt(col + 4, row + 1);
  expect(lamp()?.layers?.some(({ color }) => color === "warmGlow")).toBe(true);
  stack.handle({ type: "toggleLight" });
  expect(lamp()?.layers?.some(({ color }) => color === "warmGlow")).toBe(true);
  expect(game.lightLevel({ x: 0, y: 0 })).toBe(100);
});

it("blocks a step into a campfire and flickers within a fixed light radius", () => {
  const start = map(["@F.........", "...........", ".F........."], "lit");
  start.location.entities[2] = {
    id: 2,
    position: { x: 8, y: 0 },
    lightSource: { kind: "white", radius: 2, intensity: 12 },
  };
  const game = createGame({ start, content: depotContent, seed: "campfire" });
  expect(nearCampfire(depotContent, game.state.location, { x: 0, y: 0 })).toBe(true);
  expect(nearCampfire(depotContent, game.state.location, { x: 3, y: 0 })).toBe(true);
  expect(nearCampfire(depotContent, game.state.location, { x: 4, y: 0 })).toBe(false);
  const blocked = game.execute({ type: "move", ...player, direction: "east" });
  expect(blocked.ok).toBe(false);
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let frame: ((progress: number | undefined) => void) | undefined;
  const stop = vi.fn();
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      animateFire(paint) {
        frame = paint;
        return stop;
      },
    }),
  );
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("@"));
  const col = term.toText().split("\n")[row]!.indexOf("@");
  expect(term.cellAt(col + 1, row)?.fg).toBe("fireLight");
  const hash = stateHash(game.state);
  const glow = (x: number, y = 0) =>
    term.cellAt(col + x, row + y)?.layers?.find(({ color }) => color === "fireGlow")?.opacity;
  const steadyCenter = glow(1)!;
  const steadyEdge = glow(8)!;
  const steadyOtherFire = glow(1, 2)!;
  expect(frame).toBeDefined();
  const brightness = new Set<number>();
  let independentFlicker = false;
  for (const progress of [0, 0.01, 0.02, 0.03]) {
    frame?.(progress);
    expect(glow(1)).toBeGreaterThan(0);
    expect(glow(8)).toBeGreaterThan(0);
    expect(glow(9)).toBeUndefined();
    const scale = glow(1)! / steadyCenter;
    expect(glow(8)! / steadyEdge).toBeCloseTo(scale, 5);
    brightness.add(scale);
    independentFlicker ||= Math.abs(glow(1, 2)! / steadyOtherFire - scale) > 0.001;
  }
  expect(brightness.size).toBeGreaterThan(1);
  expect(independentFlicker).toBe(true);
  expect(stateHash(game.state)).toBe(hash);
  stack.push({ onAction() {}, render() {} });
  expect(stop).toHaveBeenCalledOnce();
});

function observerGame(seed: string, output?: DebugMessage[]) {
  const start = map(["@......b................"]);
  const hero = start.location.entities[1]!;
  hero.inventory = {
    items: [
      { id: 20, templateId: "item.flashlight", count: 1 },
      { id: 21, templateId: "item.pistol", count: 1, loaded: 6 },
    ],
  };
  hero.equipment = { light: 20, hand: 21 };
  return createGame({
    start,
    content: depotContent,
    seed,
    allowDevCommands: true,
    debug: {
      report() {},
      trace(_channel, message) {
        output?.push(message());
      },
    },
  });
}

it("makes a carried lamp reveal the courier to an NPC and replays the resulting AI turns", () => {
  const hidden = observerGame("hidden-from-bandit");
  run(hidden, { type: "wait", ...player });
  expect(hidden.state.location.entities[2]?.brain?.memory.targetId).toBeUndefined();
  const game = observerGame("seen-by-bandit");
  const commands = [
    { type: "toggleLight", ...player },
    { type: "move", ...player, direction: "east" },
  ] as const satisfies readonly Command[];
  run(game, commands[0]);
  expect(game.state.location.entities[2]?.brain?.memory.targetId).toBe(actor);
  run(game, commands[1]);
  expect(game.lightLevel({ x: 1, y: 0 })).toBe(100);
  expect(replayScenario(observerGame, { version: 1, seed: "seen-by-bandit", commands }).hash).toBe(
    stateHash(game.state),
  );
});

it("uses a real accuracy penalty on dark targets and keeps the combat log anonymous", () => {
  function shot(lit: boolean) {
    const debug: DebugMessage[] = [];
    const game = observerGame("dark-shot", debug);
    if (lit) {
      run(game, { type: "dev.fullbright", ...player, enabled: true });
    }
    run(game, { type: "fire", ...player, target: { x: 7, y: 0 } });
    const accuracy = Number(debug.find(({ key }) => key === "dev.trace.combat.roll")?.params.clean);
    return { accuracy, log: game.state.core.log };
  }
  const dark = shot(false);
  expect(dark.accuracy).toBeLessThan(shot(true).accuracy);
  expect(dark.log.some(({ key }) => key === "log.shadowHit" || key === "log.shadowMiss")).toBe(
    true,
  );
  expect(JSON.stringify(dark.log)).not.toContain("creature.bandit");
});

it("round-trips a dark save with its light switch and memory without serializing the solved field", () => {
  const decoded = decodeSave(fixture, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, depotContent);
  expect(game.lightLevel({ x: 3, y: 0 })).toBeGreaterThan(0);
  const file = encodeSave(decoded.value.name, game.snapshot());
  expect(decodeSave(file, depotContent)).toEqual(decoded);
  expect(file).not.toMatch(/"levels"|"glow"|"kind":2/u);
  expect(decodeSave(fixture.replace('"lit": true', '"lit": 1'), depotContent)).toMatchObject({
    ok: false,
  });
});

it("forgets unlit floors marked as outlines by an old save but retains real discoveries", () => {
  const game = createGame({
    start: map(["@...#+"]),
    content: depotContent,
    seed: "remembered-outlines",
  });
  const snapshot = game.snapshot();
  const savedMap = snapshot.locations[0]!;
  savedMap.explored.set([1, 1, 2, 0, 2, 2]);
  savedMap.rememberedTiles?.set([0, 0, 0, 0, 1, 7]);
  const legacy = encodeSave("outlines", snapshot).replace(/"saveVersion":\d+/u, '"saveVersion":20');
  const decoded = decodeSave(legacy, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  expect([...decoded.value.snapshot.locations[0]!.explored]).toEqual([1, 1, 0, 0, 2, 2]);
});

it("round-trips stains on a single wall face and migrates older stains evenly", () => {
  const decoded = decodeSave(wallFixture, depotContent);
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const { name, snapshot } = decoded.value;
  const game = loadGame(snapshot, depotContent);
  const wall = { x: 1, y: 0 };
  const fromWest = { x: 0, y: 0 };
  const fromEast = { x: 2, y: 0 };
  const stain = game.state.location.blood?.[1];
  expect(bloodFacing(stain, wall, fromWest)?.amount).toBe(4);
  expect(bloodFacing(stain, wall, fromEast)).toBeUndefined();
  expect(decodeSave(encodeSave(name, game.snapshot()), depotContent)).toEqual(decoded);
  const legacy = wallFixture
    .replace('"saveVersion": 18', '"saveVersion": 17')
    .replace(
      '{ "faces": { "west": { "color": "blood.red", "amount": 4 } } }',
      '{ "color": "blood.red", "amount": 4 }',
    );
  const migrated = decodeSave(legacy, depotContent);
  expect(migrated.ok).toBe(true);
  if (migrated.ok) {
    expect(
      bloodFacing(migrated.value.snapshot.locations[0]!.blood?.[1], wall, fromEast)?.amount,
    ).toBe(4);
  }
  expect(decodeSave(wallFixture.replace('"west"', '"up"'), depotContent).ok).toBe(false);
});

it("keeps a remembered outline until the player sees the changed terrain again", () => {
  const start = map(["@..#.............................."], "outdoor");
  const game = createGame({ start, content: depotContent, seed: "memory", allowDevCommands: true });
  const wall = 3;
  expect(game.state.location.rememberedTiles?.[wall]).toBe(1);
  expect(game.state.location.explored[wall]).toBe(2);
  run(game, { type: "dev.teleport", ...player, to: { x: 22, y: 0 } });
  const snapshot = game.snapshot();
  snapshot.locations[0]!.tiles[wall] = 5;
  const restored = loadGame(snapshot, depotContent, { allowDevCommands: true });
  expect(restored.visibilityAt({ x: 3, y: 0 })).toBe("unseen");
  expect(restored.state.location.rememberedTiles?.[wall]).toBe(1);
  run(restored, { type: "dev.teleport", ...player, to: { x: 2, y: 0 } });
  expect(restored.state.location.rememberedTiles?.[wall]).toBe(5);
});

it("installs lighting in a visited older map without rebuilding tiles changed by the player", () => {
  const game = createDepotGame("before-light", { allowDevCommands: true });
  run(game, { type: "dev.goto", ...player, location: "location.settlement" });
  const snapshot = game.snapshot();
  const world = snapshot.core.world!;
  const definition = world.locations[game.state.location.id]!;
  if (definition.source.kind !== "map") {
    throw new Error("Expected an authored settlement.");
  }
  const oldBlueprint = {
    ...definition.source.map,
    lighting: undefined,
    features: definition.source.map.features.filter(
      ({ tile }) => tile !== lightTiles.lamp && tile !== lightTiles.fire,
    ),
  };
  world.locations[definition.id] = {
    ...definition,
    lighting: undefined,
    source: { kind: "map", map: oldBlueprint },
  };
  const previous = snapshot.locations.find(({ id }) => id === definition.id)!;
  previous.lighting = undefined;
  delete previous.rememberedTiles;
  const fire = cellIndex({ x: 7, y: 11 }, previous.width);
  const damaged = cellIndex({ x: 21, y: 10 }, previous.width);
  previous.tiles[fire] = 0;
  previous.tiles[damaged] = 5;
  const upgraded = upgradeDepotSave(snapshot);
  const loaded = loadGame(upgraded, depotContent);
  expect(loaded.state.location.lighting).toBe("outdoor");
  expect(loaded.state.location.tiles[fire]).toBe(lightTiles.fire);
  expect(loaded.state.location.tiles[damaged]).toBe(5);
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
});

it("adds the two-fire room to old saves while keeping the entrance fire and terrain changes", () => {
  const game = createDepotGame("settlement-fire-room", { allowDevCommands: true });
  run(game, { type: "dev.goto", ...player, location: "location.settlement" });
  const snapshot = game.snapshot();
  const entry = snapshot.core.world!.locations["location.settlement"]!;
  if (entry.source.kind !== "map") {
    throw new Error("Expected an authored settlement.");
  }
  const { door, features } = settlementFireRoom;
  const map = entry.source.map;
  const saved = snapshot.locations.find(({ id }) => id === entry.id)!;
  const index = ({ x, y }: { x: number; y: number }) => cellIndex({ x, y }, map.width);
  const fires = () => Array.from(game.state.location.tiles).filter((id) => id === lightTiles.fire);
  expect(fires()).toHaveLength(3);
  expect(game.state.location.tiles[index({ x: 7, y: 11 })]).toBe(lightTiles.fire);
  expect(game.state.location.tiles[index({ x: 11, y: 9 })]).toBe(0);
  expect(game.state.location.doors?.[index(door.position)]?.open).toBe(false);
  const before = {
    ...map,
    features: [
      ...map.features.filter(
        (feature) => !features.some(({ x, y }) => feature.x === x && feature.y === y),
      ),
      { x: 11, y: 13, tile: lightTiles.fire },
      { x: 11, y: 9, tile: lightTiles.fire },
    ],
    doors: map.doors?.filter(({ tag }) => tag !== door.tag),
  };
  snapshot.core.world!.locations[entry.id] = { ...entry, source: { kind: "map", map: before } };
  const previous = buildLocation(before);
  saved.tiles = previous.tiles;
  saved.doors = previous.doors;
  const changed = index({ x: 10, y: 12 });
  saved.tiles[changed] = 5;
  const upgraded = upgradeDepotSave(snapshot);
  const loaded = loadGame(upgraded, depotContent).state.location;
  expect(loaded.tiles[index({ x: 11, y: 9 })]).toBe(0);
  expect(loaded.tiles[index({ x: 15, y: 15 })]).toBe(lightTiles.fire);
  expect(loaded.tiles[changed]).toBe(5);
  expect(loaded.doors?.[index(door.position)]?.tag).toBe(door.tag);
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
});

it("removes old ceiling lamps in procedural laboratories without replacing damaged terrain", () => {
  const game = createDepotGame("procedural-lamps", { allowDevCommands: true });
  run(game, { type: "dev.goto", ...player, location: "location.lab.1" });
  const snapshot = game.snapshot();
  const labs = snapshot.core.world!.locations;
  const visited = labs["location.lab.1"]!;
  const unvisited = labs["location.lab.2"]!;
  if (visited.source.kind !== "rooms" || unvisited.source.kind !== "rooms") {
    throw new Error("Expected generated laboratories.");
  }
  const map = snapshot.locations.find(({ id }) => id === visited.id)!;
  const floor = visited.source.floor;
  const where = Array.from(map.tiles.keys())
    .filter((index) => map.tiles[index] === floor)
    .slice(0, 2);
  expect(where.length).toBeGreaterThan(1);
  map.tiles[where[0]!] = 5;
  map.tiles[where[1]!] = lightTiles.whiteLamp;
  labs[visited.id] = { ...visited, source: { ...visited.source, lamp: lightTiles.whiteLamp } };
  labs[unvisited.id] = {
    ...unvisited,
    source: { ...unvisited.source, lamp: lightTiles.whiteLamp },
  };
  const upgraded = upgradeDepotSave(snapshot);
  const loaded = loadGame(upgraded, depotContent, { allowDevCommands: true });
  expect(loaded.state.location.tiles[where[0]!]).toBe(5);
  expect(loaded.state.location.tiles[where[1]!]).toBe(floor);
  run(loaded, { type: "dev.goto", ...player, location: "location.lab.2" });
  expect(loaded.state.location.tiles).not.toContain(lightTiles.whiteLamp);
  expect(decodeSave(encodeSave("laboratory", loaded.snapshot()), depotContent).ok).toBe(true);
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
});

it("turns the blades of a running fan between frames without spending a turn", () => {
  const fan = depotContent.tiles.findIndex((tile) => tile.id === "tile.fan");
  const game = createGame({
    start: asciiStart(["@V..."], { ...legend, V: { tile: fan } }),
    content: depotContent,
    seed: "fan",
  });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let turn: ((progress: number) => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      animateFire(paint) {
        turn = paint;
        return () => {
          turn = undefined;
        };
      },
    }),
  );
  const rows = () => term.toText().split("\n");
  const y = rows().findIndex((line) => line.includes("@"));
  const x = rows()[y]!.indexOf("@") + 1;
  const time = game.state.core.time;
  const frames = [0, 1, 2, 3].map((step) => {
    turn?.((step + 0.5) / 144);
    return term.cellAt(x, y)?.ch;
  });
  expect(frames).toEqual(["+", "×", "+", "×"]);
  expect(game.state.core.time).toBe(time);
});
