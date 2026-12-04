import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { cellIndex } from "../sim/core/grid";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { emitNoise, noiseField } from "../sim/rules/noise";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v19.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import type { ContentRegistry } from "../sim/templates";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);
const legend = {
  "@": { tile: 0, creature: "creature.courier", player: true },
  ".": { tile: 0 },
  "#": { tile: 1 },
  "+": { tile: 7 },
  b: { tile: 0, creature: "creature.bandit" },
  r: { tile: 0, creature: "creature.rat" },
  c: { tile: 0, creature: "creature.cyborg" },
  g: { tile: 0, creature: "creature.settlementGuard" },
  d: { tile: 0, creature: "creature.deaf" },
} as const;

const content: ContentRegistry = {
  ...depotContent,
  creatures: {
    ...depotContent.creatures,
    "creature.bandit": {
      ...depotContent.creatures["creature.bandit"],
      speed: 15,
      sightRadius: 1,
      startingItems: [],
    },
    "creature.deaf": {
      ...depotContent.creatures["creature.bandit"],
      id: "creature.deaf",
      speed: 15,
      hearing: 0,
      sightRadius: 1,
    },
  },
};
const memory = (game: Game, id = 2) => game.state.location.entities[id]?.brain?.memory;

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function armed(
  lines: readonly string[],
  seed: string,
  weapon: "pistol" | "rocketLauncher" | "knife" = "pistol",
  rules = content,
) {
  const start = asciiStart(lines, legend);
  start.location.lighting = "dark";
  const courier = start.location.entities[1]!;
  courier.inventory = {
    items: [
      {
        id: 100,
        count: 1,
        templateId: `item.${weapon}`,
        ...(weapon === "knife" ? {} : { loaded: weapon === "rocketLauncher" ? 1 : 6 }),
      },
    ],
  };
  courier.equipment = { hand: 100 };
  courier.stats = { strength: 8, dexterity: 7, intelligence: 5, armor: 0 };
  return createGame({ start, content: rules, seed, allowDevCommands: true });
}

it("propagates around a corner, blocks sound through a sealed wall and loses volume at a shut door", () => {
  const source = { x: 1, y: 1 };
  const afterWall = { x: 5, y: 1 };
  const volume = (rows: readonly string[], loudness: number) => {
    const { location } = asciiStart(rows, legend);
    return noiseField(content, location, source, loudness).levels[
      cellIndex(afterWall, location.width)
    ];
  };
  expect(volume(["#######", "#@.#..#", "#..#..#", "#.....#", "#######"], 20)).toBe(12);
  expect(volume(["#######", "#@....#", "#.....#", "#.....#", "#######"], 20)).toBe(16);
  expect(volume(["#######", "#@.#..#", "#..#..#", "#..#..#", "#######"], 100)).toBe(0);
  const { location } = asciiStart(["#######", "#@.+..#", "#..#..#", "#######"], legend);
  const door = cellIndex({ x: 3, y: 1 }, location.width);
  const far = cellIndex(afterWall, location.width);
  location.doors = { [door]: { open: false, openTile: 8, closedTile: 7 } };
  expect(noiseField(content, location, source, 20).levels[far]).toBe(4);
  location.doors[door]!.open = true;
  location.tiles[door] = 8;
  expect(noiseField(content, location, source, 20).levels[far]).toBe(16);
});

it("sends a bandit to a shot while a rat flees and a deaf NPC does not react", () => {
  const game = armed(["@.............b.r.d.........."], "react-to-shot", "pistol", {
    ...content,
    relations: {
      ...content.relations,
      "faction.animals": { "faction.courier": "hostile" },
      "faction.bandits": { "faction.courier": "hostile" },
    },
  });
  const events = run(game, { type: "fire", actor, target: { x: 5, y: 0 } });
  expect(memory(game)?.noise).toMatchObject({
    position: { x: 1, y: 0 },
    kind: "shot",
    reaction: "investigate",
  });
  expect(game.state.location.entities[2]?.position?.x).toBeLessThan(14);
  expect(game.state.location.entities[3]?.position?.x).toBeGreaterThan(16);
  expect(memory(game, 4)?.noise).toBeUndefined();
  expect(events).toContainEqual(expect.objectContaining({ type: "noiseAnswered" }));
});

it("keeps adjacent melee local and raises alert after three shots, with exact save and replay", () => {
  const lines = ["@r..............b............"];
  const quiet = armed(lines, "quiet-melee", "knife");
  run(quiet, { type: "attack", actor, target: 2 });
  expect(memory(quiet, 3)?.noise).toBeUndefined();
  const create = (seed: string) => armed(lines, seed);
  const game = create("three-shots");
  const shot = { type: "fire", actor, target: { x: 6, y: 0 } } as const;
  run(game, shot);
  expect(memory(game, 3)?.awareness?.level).toBe("suspicious");
  run(game, shot);
  expect(memory(game, 3)?.awareness?.level).toBe("suspicious");
  run(game, shot);
  expect(memory(game, 3)?.awareness?.level).toBe("alert");
  expect(memory(game, 3)?.noise?.repeats).toBe(3);
  const saved = decodeSave(encodeSave("alert", game.snapshot()), content);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const resumed = loadGame(saved.value.snapshot, content);
  expect(resumed.lastNoise()).toBeUndefined();
  expect(stateHash(resumed.state)).toBe(stateHash(game.state));
  expect(
    replayScenario(create, { version: 1, seed: "three-shots", commands: [shot, shot, shot] }).hash,
  ).toBe(stateHash(game.state));
});

it("hears an alarm from around a corner and stops marking the sound when the timer expires", () => {
  const game = armed(["@...#..........", "...........c..."], "alarm");
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let clear: (() => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, content, text, {
      scheduleSoundCue(ms, expire) {
        expect(ms).toBe(1400);
        clear = expire;
        return () => {
          clear = undefined;
        };
      },
    }),
  );
  const events = run(game, { type: "fire", actor, target: { x: 4, y: 0 } });
  expect(events).toContainEqual(
    expect.objectContaining({ type: "noiseEmitted", kind: "alarm", actor: 2 }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "noiseHeard",
      kind: "alarm",
      direction: "east",
      marker: expect.any(Object),
    }),
  );
  expect(term.toText()).toContain("Вы слышите сигнал тревоги на востоке.");
  expect(term.toText()).toContain("?");
  clear?.();
  stack.requestRender();
  expect(term.toText()).not.toContain("?");
});

it("lets an undetected enemy hear blasts at the far end of the level, including blasts that breach walls", () => {
  for (const center of ["#", "."]) {
    const row = `@...${center}${".".repeat(34)}b...`;
    const game = armed([row], "far-blast", "rocketLauncher");
    run(game, { type: "fire", actor, target: { x: 4, y: 0 } });
    expect(memory(game)?.noise).toMatchObject({ position: { x: 4, y: 0 }, kind: "blast" });
    expect(memory(game)?.awareness?.level).toBe("suspicious");
  }
});

it("wakes a scheduled sleeper only when the sound arrives above its threshold", () => {
  const { location, playerId } = asciiStart(["@.g..."], legend);
  location.entities[2] = { ...location.entities[2]!, schedule: "schedule.testBed" };
  const withSleep: ContentRegistry = {
    ...content,
    schedules: {
      ...content.schedules,
      "schedule.testBed": [{ from: 0, to: 600, place: { zone: "bed" }, activity: "sleep" }],
    },
  };
  const game = createGame({
    start: {
      location: { ...location, zones: { bed: { x: 2, y: 0, width: 1, height: 1 } } },
      playerId,
    },
    content: withSleep,
    seed: "wake",
    allowDevCommands: true,
  });
  run(game, { type: "dev.noise", actor, loudness: 9 });
  expect(memory(game)?.awakenedUntil).toBeUndefined();
  run(game, { type: "dev.noise", actor, loudness: 14 });
  expect(memory(game)?.awakenedUntil).toBeGreaterThan(game.state.core.time);
  run(game, { type: "dev.advanceTime", actor, ticks: 31 * TICKS_PER_SECOND });
  expect(memory(game)?.awakenedUntil).toBeUndefined();
});

it("becomes alert when a hostile target is seen without a loud sound", () => {
  const game = armed(["@b..."], "see-enemy");
  run(game, { type: "wait", actor });
  expect(memory(game)?.awareness?.level).toBe("alert");
  expect(memory(game)?.targetId).toBe(actor);
  expect(memory(game)?.noise).toBeUndefined();
});

it("round-trips the sound memory fixture and rejects corrupt values", () => {
  const saved = decodeSave(fixture, content);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  expect(decodeSave(encodeSave(saved.value.name, saved.value.snapshot), content)).toEqual(saved);
  expect(decodeSave(fixture.replace('"loudness": 22', '"loudness": 101'), content).ok).toBe(false);
});

it("bounds computation even for an explosion in a large cave", () => {
  const { location } = asciiStart(
    Array.from({ length: 132 }, (_, y) => {
      if (y === 60) {
        return `${".".repeat(90)}@${".".repeat(89)}`;
      }
      return y % 10 === 0 ? ".".repeat(180) : `${"#.".repeat(35)}${".".repeat(110)}`;
    }),
    legend,
  );
  const began = performance.now();
  const wave = noiseField(content, location, { x: 90, y: 60 }, 86);
  expect(performance.now() - began).toBeLessThan(150);
  expect(wave.levels[60 * 180 + 96]).toBe(80);
  expect(wave.levels[0]).toBe(0);
});

it("decays alert when it is not reinforced", () => {
  const game = armed(["@....................b..."], "script-noise");
  const snapshot = game.snapshot();
  const state = { core: snapshot.core, location: snapshot.locations[0]! };
  for (let repeats = 0; repeats < 3; repeats += 1) {
    emitNoise(state, content, { kind: "alarm", position: { x: 4, y: 0 } }, 999);
  }
  expect(state.location.entities[2]?.brain?.memory.awareness?.level).toBe("alert");
  const resumed = loadGame(snapshot, content, { allowDevCommands: true });
  run(resumed, { type: "dev.advanceTime", actor, ticks: 13 * TICKS_PER_SECOND });
  expect(memory(resumed)?.awareness?.level).toBe("suspicious");
  run(resumed, { type: "dev.advanceTime", actor, ticks: 8 * TICKS_PER_SECOND });
  expect(memory(resumed)?.awareness).toBeUndefined();
});

it("investigates the remembered position, checks the area and goes back to the assigned post", () => {
  const start = asciiStart(["@.....g..."], legend);
  const location = { ...start.location, zones: { post: { x: 6, y: 0, width: 1, height: 1 } } };
  location.entities[2] = { ...location.entities[2]!, schedule: "schedule.testPost" };
  const withPost: ContentRegistry = {
    ...content,
    schedules: {
      ...content.schedules,
      "schedule.testPost": [{ from: 0, to: 600, place: { zone: "post" }, activity: "guard" }],
    },
  };
  const game = createGame({
    start: { ...start, location },
    content: withPost,
    seed: "post",
    allowDevCommands: true,
  });
  run(game, { type: "dev.noise", actor, loudness: 24 });
  run(game, { type: "dev.advanceTime", actor, ticks: 6 * TICKS_PER_SECOND });
  expect(game.state.location.entities[2]?.position).toEqual({ x: 1, y: 0 });
  expect(memory(game)?.noise?.checkingSince).toBeDefined();
  run(game, { type: "dev.advanceTime", actor, ticks: 9 * TICKS_PER_SECOND });
  expect(memory(game)?.noise).toBeUndefined();
  expect(game.state.location.entities[2]?.position).toEqual({ x: 6, y: 0 });
});

it("interrupts the courier's sleep on a door timer without dealing damage", () => {
  const start = asciiStart(["@+..."], legend);
  start.location.tiles[1] = 8;
  start.location.doors = {
    1: {
      open: true,
      closedTile: 7,
      openTile: 8,
      hours: { from: 0, to: 209 },
    },
  };
  start.location.entities[2] = { id: 2, position: { x: 0, y: 0 }, object: "object.bed" };
  const game = createGame({ start, content, seed: "door-wake" });
  const events = run(game, { type: "sleep", actor });
  expect(events).toContainEqual(expect.objectContaining({ type: "noiseHeard", kind: "door" }));
  expect(events).toContainEqual(
    expect.objectContaining({ type: "timePassed", interrupted: "noise" }),
  );
  expect(game.state.core.time).toBeLessThan(2 * 60 * TICKS_PER_SECOND);
  expect(game.state.location.entities[1]?.health?.hp).toBe(32);
});

it("keeps the gunshot's origin in the debug field through bullet impact and NPC movement", () => {
  const game = armed(
    ["@....#........................", ".............b................"],
    "impact-noise",
  );
  const events = run(game, { type: "fire", actor, target: { x: 5, y: 0 } });
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "noiseEmitted",
      kind: "shot",
      position: { x: 0, y: 0 },
    }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "noiseEmitted",
      kind: "impact",
      position: { x: 5, y: 0 },
    }),
  );
  expect(events.some((event) => event.type === "actorMoved" && event.actor === 2)).toBe(true);
  expect(game.lastNoise()?.position).toEqual({ x: 0, y: 0 });
  expect(memory(game)?.noise?.kind).toBe("shot");
});
