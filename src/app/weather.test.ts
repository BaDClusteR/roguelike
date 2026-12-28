import { expect, it, vi } from "vitest";
import { depotContent } from "../content/depot";
import { weather } from "../content/weather";
import { recordGame, parseReplay } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { DIRECTIONS, step } from "../sim/core/geometry";
import { cellPoint, neighbors } from "../sim/core/grid";
import { TICKS_PER_MINUTE, TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { doorAt, tileAt } from "../sim/rules/terrain";
import { seesCombatTarget } from "../sim/rules/vision";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { evaluateCondition } from "../sim/script/conditions";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import {
  groundWetness,
  localWeather,
  underRoof,
  weatherAt,
  WEATHER_OVERRIDE,
  weatherRegion,
} from "../sim/world/weather";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";

const actor = 1;
const text = createTranslator("ru", ruMessages);

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function setSky(game: Game, kind: string) {
  return run(game, { type: "dev.setFlag", actor, key: WEATHER_OVERRIDE, value: kind });
}

const sky = ({ state }: Game) => localWeather(depotContent, state.core, state.location);

function field(seed: string, outdoors = true) {
  const start = asciiStart([".@.......N..........................."], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
    N: { tile: 0, creature: "creature.courier" },
  });
  return createGame({
    content: depotContent,
    seed,
    allowDevCommands: true,
    start: {
      ...start,
      location: {
        ...start.location,
        lighting: outdoors ? "outdoor" : "lit",
        triggers: [
          {
            id: "fog",
            on: { type: "weatherChanged", kind: "fog" },
            if: { type: "weather", kind: "fog" },
            do: [{ type: "setFlag", key: "test.fog", value: true }],
          },
        ],
      },
    },
  });
}

it("keeps the sky closed all year, dry more often than not, with gradual transitions", () => {
  const intervals = Array.from({ length: 365 * 4 }, (_, index) => index * weather.interval);
  const sequence = intervals.map((time) => weatherAt("year", time, "default", weather));
  const counts = new Map<string, number>();
  sequence.forEach(({ kind }, index) => {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    if (sequence[index - 1]?.kind === "storm") {
      expect(["rain", "storm"]).toContain(kind);
    }
  });
  expect(new Set(counts.keys())).toEqual(new Set(["overcast", "rain", "fog", "storm"]));
  expect(counts.get("overcast")).toBe(Math.max(...counts.values()));
  for (const index of [800, 4, 9, 1000, 256, 1, 127, 129]) {
    expect(weatherAt("year", intervals[index]! + 73, "default", weather)).toEqual(sequence[index]);
  }
});

it("reduces daylight, vision and noise outdoors and fires weather script conditions there", () => {
  const outdoors = field("weather-effects");
  const indoors = field("weather-effects", false);
  const other = { x: 9, y: 0 };
  const sound = { type: "dev.noise", actor, loudness: 40 } as const;
  for (const game of [outdoors, indoors]) {
    run(game, { type: "dev.setTime", actor, minute: 12 * 60 });
    setSky(game, "clear");
    expect(game.inSight(other)).toBe(true);
    expect(game.lightLevel(other)).toBe(100);
    run(game, sound);
    expect(game.lastNoise()?.levels[other.x]).toBe(32);
  }
  const experience = setSky(outdoors, "fog");
  expect(experience.some(({ type }) => type === "weatherChanged")).toBe(true);
  expect(outdoors.state.core.flags?.["test.fog"]).toBe(true);
  expect(outdoors.inSight(other)).toBe(false);
  const { location, core } = outdoors.state;
  expect(
    seesCombatTarget(
      depotContent,
      location,
      location.entities[2]!,
      { x: 1, y: 0 },
      core.time,
      false,
      sky(outdoors),
    ),
  ).toBe(false);
  expect(setSky(indoors, "fog").some(({ type }) => type === "weatherChanged")).toBe(false);
  expect(indoors.inSight(other)).toBe(true);
  expect(
    evaluateCondition(
      { type: "weather", kind: "fog" },
      {
        content: depotContent,
        state: indoors.state,
        subject: indoors.state.location.entities[1],
      },
    ),
  ).toBe(false);
  setSky(outdoors, "rain");
  setSky(indoors, "storm");
  run(outdoors, sound);
  run(indoors, sound);
  expect(outdoors.lastNoise()?.levels[other.x]).toBe(30);
  expect(indoors.lastNoise()?.levels[other.x]).toBe(32);
  setSky(outdoors, "storm");
  expect(outdoors.lightLevel(other)).toBe(70);
  expect(indoors.lightLevel(other)).toBe(100);
});

it("changes during a turn and resolves to the same forecast after a time jump", () => {
  const seeds = Array.from({ length: 100 }, (_, index) => `weather-change-${index}`);
  const seed = seeds.find(
    (candidate) => weatherAt(candidate, weather.interval, "default", weather).kind !== "overcast",
  )!;
  const game = field(seed);
  const jump = field(seed);
  run(game, { type: "dev.skipTime", actor, ticks: weather.interval - TICKS_PER_SECOND });
  expect(sky(game)?.kind).toBe("overcast");
  expect(run(game, { type: "wait", actor })).toContainEqual({
    type: "weatherChanged",
    actor,
    at: weather.interval,
    weather: weatherAt(seed, weather.interval, "default", weather).kind,
  });
  expect(game.state.core.log.at(-1)?.key).toBe("log.weatherChanged");
  for (let index = 0; index < 3; index += 1) {
    run(game, { type: "dev.skipTime", actor, ticks: weather.interval });
  }
  run(jump, { type: "dev.skipTime", actor, ticks: weather.interval * 4 });
  expect(sky(game)).toEqual(sky(jump));
});

it("charges the configured storm travel cost and preserves the override through a save and replay", () => {
  const make = (seed: string) => createDepotGame(seed, { allowDevCommands: true });
  const record = recordGame(make("storm-travel"));
  const { game } = record;
  run(game, { type: "dev.goto", actor, location: "location.overworld" });
  setSky(game, "storm");
  const { location } = game.state;
  const from = location.entities[actor]!.position!;
  const direction = DIRECTIONS.find(
    (dir) => tileAt(depotContent, location, step(from, dir))?.passable,
  )!;
  const tile = tileAt(depotContent, location, step(from, direction))!;
  const start = game.state.core.time;
  run(game, { type: "move", actor, direction });
  expect(game.state.core.time - start).toBe((tile.travelMinutes ?? 25) * TICKS_PER_MINUTE * 1.25);
  const save = decodeSave(encodeSave("storm", game.snapshot()), depotContent);
  expect(save.ok).toBe(true);
  if (save.ok) {
    const loaded = loadGame(save.value.snapshot, depotContent);
    expect(loaded.snapshot()).toEqual(game.snapshot());
    expect(sky(loaded)).toEqual(sky(game));
  }
  const replay = parseReplay(JSON.stringify(record.replay()));
  expect(replay).toEqual(record.replay());
  expect(replayScenario(make, replay!).hash).toBe(stateHash(game.state));
});

it("uses the same configured weather region on the atlas and at the outdoor site", () => {
  const game = createDepotGame("weather-region", { allowDevCommands: true });
  const rules = { ...weather, regionSize: 5 };
  const content = { ...depotContent, weather: rules };
  const site = game.state.core.world!.sites!["site.wastes"]!;
  run(game, { type: "dev.goto", actor, location: "location.overworld" });
  run(game, { type: "dev.teleport", actor, to: site.position });
  const onAtlas = weatherRegion(rules, game.state.core, game.state.location);
  const skyOnAtlas = localWeather(content, game.state.core, game.state.location);
  run(game, { type: "dev.goto", actor, location: site.location });
  expect(weatherRegion(rules, game.state.core, game.state.location)).toBe(onAtlas);
  expect(localWeather(content, game.state.core, game.state.location)).toEqual(skyOnAtlas);
});

it("animates rain only while the world is visible and leaves the replay state untouched", () => {
  const game = field("weather-animation");
  const record = recordGame(game);
  run(record.game, { type: "dev.setTime", actor, minute: 12 * 60 });
  setSky(record.game, "rain");
  let enabled = true;
  let tick: (() => void) | undefined;
  const cancel = vi.fn();
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      weatherAnimation: () => enabled,
      scheduleWeather(ms, paint) {
        expect(ms).toBe(60);
        tick = paint;
        return cancel;
      },
    }),
  );
  expect(term.toText()).toContain("· Дождь");
  expect(tick).toBeDefined();
  const initial = stateHash(game.state);
  tick?.();
  stack.requestRender();
  expect(stateHash(game.state)).toBe(initial);
  enabled = false;
  stack.requestRender();
  expect(cancel).toHaveBeenCalledTimes(1);
  run(record.game, { type: "wait", actor });
  expect(replayScenario(field, record.replay()).hash).toBe(stateHash(game.state));
});

it("brings the weather into the open settlement, but not into the depot or a cave", () => {
  const game = createDepotGame("weather-settlement", { allowDevCommands: true });
  for (const [location, outdoors] of [
    ["location.settlement", true],
    ["location.wastes", true],
    ["location.depot", false],
    ["location.cave.1", false],
  ] as const) {
    run(game, { type: "dev.goto", actor, location });
    setSky(game, "rain");
    expect(sky(game)?.kind).toBe(outdoors ? "rain" : undefined);
    expect(groundWetness(depotContent, game.state.core, game.state.location)).toBe(
      outdoors ? 1 : 0,
    );
  }
});

it("keeps every roofed cell of the settlement inside the walls of its house", () => {
  const game = createDepotGame("weather-roofs", { allowDevCommands: true });
  run(game, { type: "dev.goto", actor, location: "location.settlement" });
  const { location } = game.state;
  const cells = Array.from(location.tiles, (_, index) => cellPoint(index, location.width));
  const covered = cells.filter((point) => underRoof(depotContent, location, point));
  expect(covered).toHaveLength(47);
  for (const point of covered) {
    for (const near of neighbors(location, point)) {
      const inside = underRoof(depotContent, location, near);
      const tile = tileAt(depotContent, location, near)!;
      expect(inside || !tile.passable || !!doorAt(location, near)).toBe(true);
    }
  }
});

it("soaks the ground while it rains and dries it afterwards without storing anything", () => {
  const game = field("wetness");
  const { core, location } = game.state;
  const { interval } = weather;
  const kind = (segment: number) =>
    weatherAt(core.meta.worldSeed, segment * interval, "default", weather).kind;
  const wet = (segment: number) => ["rain", "storm"].includes(kind(segment));
  const segments = Array.from({ length: 2000 }, (_, index) => index + 1);
  const at = (time: number) => groundWetness(depotContent, core, location, time);
  const begins = segments.find((i) => wet(i) && !wet(i - 1))! * interval;
  expect([at(begins), at(begins + interval / 36), at(begins + interval / 2)]).toEqual([0, 0.5, 1]);
  const ends = segments.find((i) => !wet(i) && wet(i - 1))! * interval;
  expect([at(ends), at(ends + interval / 6), at(ends + interval / 2)]).toEqual([1, 0.5, 0]);
});

function showSettlement(kind: string, minute: number, at: { x: number; y: number }) {
  const game = createDepotGame("weather-view", { allowDevCommands: true });
  run(game, { type: "dev.goto", actor, location: "location.settlement" });
  run(game, { type: "dev.setTime", actor, minute });
  setSky(game, kind);
  run(game, { type: "dev.reveal", actor });
  run(game, { type: "dev.teleport", actor, to: at });
  const ticks: (() => void)[] = [];
  const draw = (moving: boolean) => {
    const term = new MemoryTerminal(100, 40);
    const stack = new ScreenStack(term, (paint) => paint());
    const screen = createWorldScreen(stack, game, depotContent, text, {
      weatherAnimation: () => moving,
      scheduleWeather(_ms, paint) {
        ticks.push(paint);
        return () => {};
      },
    });
    stack.push(screen);
    return {
      term,
      stack,
      tick() {
        ticks.pop()?.();
        stack.requestRender();
      },
    };
  };
  return { game, draw };
}

it("draws rain with signs only over the open floor and colors it by the lamp", () => {
  const { game, draw } = showSettlement("storm", 23 * 60, { x: 23, y: 17 });
  const still = draw(false).term;
  const view = draw(true);
  const before = stateHash(game.state);
  const signs = new Set<string>();
  const tones = new Set<string>();
  let changed = 0;
  for (let frame = 0; frame < 120; frame += 1) {
    for (let y = 0; y < 40; y += 1) {
      for (let x = 0; x < 100; x += 1) {
        const dry = still.cellAt(x, y);
        const cell = view.term.cellAt(x, y);
        if (cell?.ch !== dry?.ch) {
          expect(dry?.ch).toBe(".");
          signs.add(cell!.ch);
          changed += 1;
        }
        if (cell?.overlay && cell.fg === "rain") {
          tones.add(cell.overlay.fg);
        }
      }
    }
    view.tick();
  }
  expect(changed).toBeGreaterThan(1000);
  expect([...signs].sort()).toEqual([",", "O", "\\", "o", "°"].sort());
  expect(tones).toContain("warmLight");
  expect(stateHash(game.state)).toBe(before);
});

it("keeps sparks over a fire in any light and moths at a lamp only on a dry night", () => {
  const seen = (kind: string, minute: number, at: { x: number; y: number }) => {
    const view = showSettlement(kind, minute, at).draw(true);
    const tones = new Set<string>();
    for (let frame = 0; frame < 60; frame += 1) {
      for (let y = 5; y < 35; y += 1) {
        for (let x = 0; x < 100; x += 1) {
          const cell = view.term.cellAt(x, y);
          if (cell?.ch === "'") {
            tones.add(cell.fg);
          }
        }
      }
      view.tick();
    }
    return tones;
  };
  const lamp = { x: 23, y: 17 };
  const fire = { x: 8, y: 13 };
  expect(seen("clear", 23 * 60, lamp)).toEqual(new Set(["warmLight"]));
  expect(seen("clear", 12 * 60, lamp)).toEqual(new Set());
  expect(seen("rain", 23 * 60, lamp)).toEqual(new Set(["rain"]));
  expect(seen("clear", 12 * 60, fire)).toEqual(new Set(["fireLight", "flareLight"]));
  expect(seen("rain", 12 * 60, fire)).toContain("smoke");
});
