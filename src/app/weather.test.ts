import { expect, it, vi } from "vitest";
import { depotContent } from "../content/depot";
import { weather } from "../content/weather";
import { recordGame, parseReplay } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { DIRECTIONS, step } from "../sim/core/geometry";
import { TICKS_PER_MINUTE, TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { tileAt } from "../sim/rules/terrain";
import { seesCombatTarget } from "../sim/rules/vision";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { evaluateCondition } from "../sim/script/conditions";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { localWeather, weatherAt, WEATHER_OVERRIDE, weatherRegion } from "../sim/world/weather";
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

it("derives all five kinds for a year with clear weather most common and gradual transitions", () => {
  const intervals = Array.from({ length: 365 * 4 }, (_, index) => index * weather.interval);
  const sequence = intervals.map((time) => weatherAt("year", time, "default", weather));
  const counts = new Map<string, number>();
  sequence.forEach(({ kind }, index) => {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    if (sequence[index - 1]?.kind === "storm") {
      expect(["rain", "storm"]).toContain(kind);
    }
  });
  expect(counts.size).toBe(5);
  expect(counts.get("clear")).toBe(Math.max(...counts.values()));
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
    (candidate) => weatherAt(candidate, weather.interval, "default", weather).kind !== "clear",
  )!;
  const game = field(seed);
  const jump = field(seed);
  run(game, { type: "dev.skipTime", actor, ticks: weather.interval - TICKS_PER_SECOND });
  expect(sky(game)?.kind).toBe("clear");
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
        expect(ms).toBe(180);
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
