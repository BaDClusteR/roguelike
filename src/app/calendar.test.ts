import { expect, it } from "vitest";
import { storyStart } from "../content/calendar";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { calendarAt } from "../sim/core/calendar";
import { TICKS_PER_MINUTE, TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { doorAt } from "../sim/rules/terrain";
import { sightRadius } from "../sim/rules/wounds";
import { decodeSave, encodeSave } from "../sim/save/codec";
import example from "../sim/save/examples/v14.json?raw";
import { evaluateCondition } from "../sim/script/conditions";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { buildLocation } from "../sim/world/build-location";
import { dayPeriod, scheduledAtTime } from "../sim/world/schedule";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const actor = 1;
const bed = { x: 7, y: 14 };
const shopDoor = { x: 22, y: 13 };
const home = { x: 26, y: 16 };
const counter = { x: 22, y: 10 };
const second = TICKS_PER_SECOND;
const minute = TICKS_PER_MINUTE;
const hour = 60 * minute;

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function settlement(seed: string) {
  const game = createDepotGame(seed, { allowDevCommands: true });
  run(game, { type: "dev.goto", actor, location: "location.settlement" });
  return game;
}

function merchant(game: Game) {
  return Object.values(game.state.location.entities).find(
    (entity) => entity.schedule === "schedule.merchant",
  )!;
}

function setTime(game: Game, h: number, m = 0) {
  run(game, { type: "dev.setTime", actor, minute: h * 60 + m });
}

function at(h: number, m = 0, s = 0) {
  return (h * 60 + m - (storyStart.hour * 60 + storyStart.minute)) * minute + s * second;
}

it("changes calendar date at midnight and selects the period on each boundary", () => {
  expect(calendarAt(storyStart, at(23, 59, 59))).toMatchObject({ day: 20, hour: 23, second: 59 });
  expect(calendarAt(storyStart, at(24))).toEqual({
    year: 2148,
    month: 7,
    day: 21,
    hour: 0,
    minute: 0,
    second: 0,
  });
  expect(
    [at(5, 59, 59), at(6), at(10), at(18), at(22), at(24)].map((time) =>
      dayPeriod(depotContent, time),
    ),
  ).toEqual(["night", "morning", "day", "evening", "night", "night"]);
  const game = settlement("night");
  const subject = game.state.location.entities[actor]!;
  const condition = { type: "timeOfDay", period: "night" } as const;
  const matches = () =>
    evaluateCondition(condition, { content: depotContent, state: game.state, subject });
  const nightSight = sightRadius(depotContent, subject);
  expect(matches()).toBe(true);
  setTime(game, 6);
  expect(matches()).toBe(false);
  expect(sightRadius(depotContent, subject)).toBe(nightSight);
  setTime(game, 0);
  expect(calendarAt(storyStart, game.state.core.time)).toMatchObject({ day: 21, hour: 0 });
});

it("walks between the merchant's house and shop and locks the door after business hours", () => {
  const game = settlement("shop-hours");
  expect(scheduledAtTime(depotContent, merchant(game), at(24))).toMatchObject({
    activity: "sleep",
  });
  expect(scheduledAtTime(depotContent, merchant(game), at(7))).toMatchObject({ activity: "work" });
  expect(merchant(game).position).toEqual(home);
  expect(doorAt(game.state.location, shopDoor)).toMatchObject({ open: false, locked: true });
  setTime(game, 6, 59);
  const morning = run(game, { type: "dev.advanceTime", actor, ticks: 75 * second });
  expect(
    morning.some((event) => event.type === "actorMoved" && event.actor === merchant(game).id),
  ).toBe(true);
  expect(merchant(game).position).toEqual(counter);
  expect(doorAt(game.state.location, shopDoor)).toMatchObject({ open: true });
  expect(doorAt(game.state.location, shopDoor)?.locked).toBeFalsy();
  setTime(game, 18, 58);
  const evening = run(game, { type: "dev.advanceTime", actor, ticks: 130 * second });
  expect(
    evening.some((event) => event.type === "actorMoved" && event.actor === merchant(game).id),
  ).toBe(true);
  expect(merchant(game).position).toEqual(home);
  expect(doorAt(game.state.location, shopDoor)).toMatchObject({ open: false, locked: true });
});

it("sleeps on a bed for a seeded duration, recovers, and keeps schedules in replay and saves", () => {
  const seed = "calendar-replay";
  const game = settlement(seed);
  expect(game.execute({ type: "sleep", actor })).toMatchObject({ ok: false });
  const commands = [
    { type: "dev.teleport", actor, to: bed },
    { type: "dev.setPsi", actor, points: 0 },
    { type: "dev.effect", actor, effectId: "effect.focus" },
    { type: "sleep", actor },
  ] as const satisfies readonly Command[];
  const start = game.state.core.time;
  const events = commands.flatMap((command) => run(game, command));
  const elapsed = game.state.core.time - start;
  expect(elapsed).toBeGreaterThanOrEqual(6 * hour);
  expect(elapsed).toBeLessThanOrEqual(8 * hour + 55 * minute + 55 * second);
  expect(events).toContainEqual(expect.objectContaining({ type: "timePassed", elapsed }));
  expect(game.state.location.entities[actor]?.effects ?? []).toEqual([]);
  expect(game.state.location.entities[actor]?.psi?.points).toBe(20);
  expect(merchant(game).position).toEqual(counter);
  const guard = Object.values(game.state.location.entities).find(
    (entity) => entity.schedule === "schedule.guard",
  );
  expect(guard?.position).toMatchObject({ y: 14 });
  const hash = stateHash(game.state);
  expect(replayScenario(settlement, { version: 1, seed, commands }).hash).toBe(hash);
  const decoded = decodeSave(encodeSave("scheduled", game.snapshot()), depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const loaded = loadGame(decoded.value.snapshot, depotContent);
  expect(stateHash(loaded.state)).toBe(hash);
});

it("advances eight hours while the settlement is offscreen and places its actors on arrival", () => {
  const game = settlement("catch-up-schedules");
  run(game, { type: "dev.goto", actor, location: "location.depot" });
  run(game, { type: "dev.killGroup", actor, scope: "hostile" });
  const startedAt = game.state.core.time;
  const start = performance.now();
  run(game, { type: "rest", actor, minutes: 480 });
  expect(performance.now() - start).toBeLessThan(1500);
  expect(game.state.core.time).toBe(startedAt + 8 * hour);
  run(game, { type: "dev.goto", actor, location: "location.settlement" });
  expect(merchant(game).position).toEqual(counter);
  expect(doorAt(game.state.location, shopDoor)).toMatchObject({ open: true });
});

it("wakes when a hostile enters sight, at the same tick it takes that step", () => {
  const start = asciiStart(["@............c"], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
    c: { tile: 0, creature: "creature.cat" },
  });
  start.location.entities[2]!.actor!.nextActAt = 2 * second;
  start.location.entities[3] = { id: 3, object: "object.bed", position: { x: 0, y: 0 } };
  const game = createGame({ start, content: depotContent, seed: "nearby-cat" });
  expect(game.isVisible({ x: 13, y: 0 })).toBe(false);
  const events = run(game, { type: "sleep", actor });
  const arrival = events.find(
    (event) => event.type === "actorMoved" && event.actor === 2 && event.to.x === 12,
  );
  expect(arrival).toBeDefined();
  expect(game.state.core.time).toBe(arrival?.at);
  expect(events).toContainEqual(
    expect.objectContaining({ type: "timePassed", interrupted: "threat" }),
  );
  expect(game.state.core.log.at(-1)).toMatchObject({
    key: "log.threatSpotted.sleep",
    priority: "important",
  });
  expect(game.execute({ type: "sleep", actor })).toEqual({
    ok: false,
    reason: "command.restThreat",
  });
});

it("wakes from timed damage and ends recovery as soon as Psi is full", () => {
  const game = settlement("interrupted");
  run(game, { type: "dev.teleport", actor, to: bed });
  run(game, { type: "dev.effect", actor, effectId: "effect.poison" });
  const events = run(game, { type: "sleep", actor });
  const pulse = events.find(({ type }) => type === "effectDamage");
  expect(pulse).toBeDefined();
  expect(game.state.core.time).toBe(pulse?.at);
  expect(events).toContainEqual(
    expect.objectContaining({ type: "timePassed", interrupted: "damage" }),
  );

  const safe = settlement("recover");
  run(safe, { type: "dev.setPsi", actor, points: 19 });
  const before = safe.state.core.time;
  run(safe, { type: "rest", actor, untilRecovered: true });
  expect(safe.state.location.entities[actor]?.psi?.points).toBe(20);
  expect(safe.state.core.time).toBeGreaterThan(before);
  expect(safe.state.core.time).toBeLessThan(before + minute);
});

it("round-trips the version fourteen fixture with a scheduled actor and a locked shop", () => {
  const result = decodeSave(example, depotContent);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  const { name, snapshot } = result.value;
  const game = loadGame(snapshot, depotContent, { allowDevCommands: true });
  expect(merchant(game).position).toEqual({ x: 1, y: 0 });
  expect(doorAt(game.state.location, { x: 3, y: 0 })).toMatchObject({
    duringHours: false,
    locked: true,
  });
  expect(decodeSave(encodeSave(name, game.snapshot()), depotContent)).toEqual(result);
  setTime(game, 7);
  expect(merchant(game).position).toEqual({ x: 2, y: 0 });
  expect(doorAt(game.state.location, { x: 3, y: 0 })).toMatchObject({
    duringHours: true,
    open: true,
  });
  expect(
    decodeSave(example.replace('"duringHours": false', '"duringHours": 0'), depotContent),
  ).toEqual({
    ok: false,
    reason: "save.invalid",
  });
});

it("adds the shop, schedules and bed to an existing version thirteen settlement", () => {
  const original = settlement("old-settlement").snapshot();
  const definition = original.core.world!.locations["location.settlement"]!;
  if (definition.source.kind !== "map") {
    throw new Error("Missing settlement map.");
  }
  const blueprint = definition.source.map;
  const former = {
    ...blueprint,
    features: blueprint.features.filter(({ x, y }) => x < 19 || x > 24 || y < 8 || y > 13),
    doors: blueprint.doors?.filter(({ hours }) => !hours),
    actors: blueprint.actors?.map((spawn) => ({ ...spawn, schedule: undefined })),
    zones: undefined,
    objects: undefined,
  };
  original.core.world!.locations[definition.id] = {
    ...definition,
    source: { kind: "map", map: former },
  };
  const before = buildLocation(former);
  const old = {
    ...original,
    locations: original.locations.map((map) => {
      if (map.id !== definition.id) {
        return map;
      }
      const entities = Object.fromEntries(
        Object.values(map.entities).flatMap((entity) =>
          entity.object === "object.bed" ? [] : [[entity.id, { ...entity, schedule: undefined }]],
        ),
      );
      entities[actor]!.position = { x: 22, y: 12 };
      return { ...map, entities, tiles: before.tiles, doors: before.doors, zones: undefined };
    }),
  };
  const versionThirteen = encodeSave("before schedules", old).replace(
    '"saveVersion":17',
    '"saveVersion":13',
  );
  const decoded = decodeSave(versionThirteen, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const snapshot = upgradeDepotSave(decoded.value.snapshot);
  expect(upgradeDepotSave(snapshot)).toBe(snapshot);
  const game = loadGame(snapshot, depotContent, { allowDevCommands: true });
  expect(doorAt(game.state.location, shopDoor)).toMatchObject({ locked: true });
  expect(game.state.location.entities[actor]?.position).not.toEqual({ x: 22, y: 12 });
  expect(merchant(game).position).toEqual(home);
  run(game, { type: "dev.teleport", actor, to: bed });
  expect(game.execute({ type: "sleep", actor }).ok).toBe(true);
  expect(merchant(game).position).toEqual(counter);
});

it("offers sleep at a bed, waits an entered duration, and renders the transition and elapsed time", () => {
  const game = settlement("rest-screen");
  run(game, { type: "dev.teleport", actor, to: bed });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let frame: ((progress: number | undefined) => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, depotContent, createTranslator("ru", ruMessages, ruLexicon), {
      animateBreak: (paint) => {
        frame = paint;
      },
    }),
  );
  expect(term.toText()).toContain("20 июля, 03:28 · ночь");
  stack.handle({ type: "openRest" });
  expect(term.toText()).toContain("Спать");
  stack.handle({ type: "confirm" });
  stack.handle({ type: "text", text: "8" });
  stack.handle({ type: "confirm" });
  expect(game.state.core.time).toBe(8 * minute);
  expect(term.toText()).not.toContain("Отдых и ожидание");
  frame?.(undefined);
  stack.handle({ type: "interact" });
  // The hero gets under the blanket before anything else happens.
  const lies = () => {
    term.flush();
    return Array.from({ length: 25 * 80 }, (_, cell) =>
      term.cellAt(cell % 80, Math.floor(cell / 80)),
    ).some((cell) => cell?.ch === "@" && cell.layers?.some(({ color }) => color === "blanket"));
  };
  expect(game.state.core.time).toBe(8 * minute);
  frame?.(0.5);
  expect(lies()).toBe(true);
  frame?.(undefined);
  expect(game.state.core.time).toBeGreaterThan(6 * hour);
  expect(frame).toBeDefined();
  frame?.(0.05);
  expect(term.toText().split("\n").slice(4)).not.toContainEqual(expect.stringContaining("Прошло"));
  expect(term.cellAt(0, 0)?.layers?.at(-1)?.color).toBe("restDark");
  frame?.(0.5);
  expect(term.toText()).toContain("Прошло");
  expect(term.cellAt(0, 0)?.layers?.at(-1)?.opacity).toBe(1);
  frame?.(0.9);
  expect(term.toText().split("\n").slice(4)).not.toContainEqual(expect.stringContaining("Прошло"));
  frame?.(undefined);
  expect(term.toText()).toContain("Вы проснулись");
});
