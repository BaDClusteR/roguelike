import { expect, expectTypeOf, it, vi } from "vitest";
import type { Command, RejectReason } from "./commands/command";
import { DIRECTIONS } from "./core/geometry";
import { cellIndex } from "./core/grid";
import { createRngState, deriveSeed, Rng } from "./core/rng";
import { TICKS_PER_SECOND } from "./core/time";
import type { Game } from "./game";
import { createGame } from "./game";
import { asciiStart, runScenario, scenario, stateHash, testContent } from "./testing/scenario";

it("reveals cells in a circle while retaining the cardinal range and wall shadows", () => {
  const game = scenario([
    ".........",
    ".........",
    ".........",
    ".........",
    "....@.#..",
    ".........",
    ".........",
    ".........",
    ".........",
  ]);
  const { location } = game.state;
  for (const point of [
    { x: 0, y: 4 },
    { x: 6, y: 4 },
    { x: 6, y: 7 },
  ]) {
    expect(game.isVisible(point)).toBe(true);
    expect(location.explored[cellIndex(point, location.width)]).toBe(1);
  }
  for (const point of [
    { x: 8, y: 8 },
    { x: 1, y: 1 },
    { x: 7, y: 4 },
  ]) {
    expect(game.isVisible(point)).toBe(false);
    expect(location.explored[cellIndex(point, location.width)]).toBe(0);
  }
});

it.each([
  { direction: "north", reason: "command.blockedTile" },
  { direction: "east", reason: "command.blockedTile" },
  { direction: "west", reason: "command.outsideMap" },
] as const)(
  "rejects a step $direction without advancing time ($reason)",
  ({ direction, reason }) => {
    const game = scenario(["#..", "@+F"]);
    const before = structuredClone(game.state);
    const observe = vi.fn();
    game.subscribe(observe);

    expect(game.execute({ type: "move", actor: 1, direction })).toEqual({ ok: false, reason });
    expect(game.state).toEqual(before);
    expect(observe).not.toHaveBeenCalled();
  },
);

it("moves, updates occupancy and costs the same for a cardinal and a diagonal step", () => {
  const game = scenario([".....", ".@.N.", "....."]);
  const move = game.execute({ type: "move", actor: 1, direction: "east" });
  expect(move).toEqual({
    ok: true,
    events: [
      {
        type: "actorMoved",
        actor: 1,
        at: 0,
        from: { x: 1, y: 1 },
        to: { x: 2, y: 1 },
        walked: true,
      },
      { type: "actorWaited", actor: 2, at: 0 },
    ],
  });
  expect(game.state.core.time).toBe(TICKS_PER_SECOND);
  expect(game.state.location.entities[1]?.position).toEqual({ x: 2, y: 1 });

  const before = structuredClone(game.state);
  expect(game.execute({ type: "move", actor: 1, direction: "east" })).toEqual({
    ok: false,
    reason: "command.occupied",
  });
  expect(game.state).toEqual(before);

  expect(game.execute({ type: "move", actor: 1, direction: "southWest" }).ok).toBe(true);
  expect(game.state.location.entities[1]?.position).toEqual({ x: 1, y: 2 });
  expect(game.state.core.time).toBe(2 * TICKS_PER_SECOND);
  expect(game.execute({ type: "move", actor: 1, direction: "north" }).ok).toBe(true);
  expect(game.state.location.entities[1]?.position).toEqual({ x: 1, y: 1 });
  expect(game.execute({ type: "move", actor: 1, direction: "east" }).ok).toBe(true);
  expect(game.state.location.entities[2]?.position).toEqual({ x: 3, y: 1 });
});

it.each([
  { glyph: "F", times: [0, 67, 134], nextActAt: 201 },
  { glyph: "S", times: [0], nextActAt: 200 },
])(
  "advances actor $glyph the expected number of times over two player turns",
  ({ glyph, times, nextActAt }) => {
    const game = scenario([`@.${glyph}`]);
    const command: Command = { type: "wait", actor: 1 };
    const { results } = runScenario(game, [command, command]);

    const waits = results.flatMap((result) => (result.ok ? result.events : []));
    expect(waits.filter((event) => event.actor === 2).map((event) => event.at)).toEqual(times);
    expect(waits.filter((event) => event.actor === 1).map((event) => event.at)).toEqual([0, 100]);
    expect(game.state.location.entities[2]?.actor?.nextActAt).toBe(nextActAt);
    expect(game.state.core.time).toBe(200);
  },
);

it("orders equal tick times by ID and refuses commands issued on behalf of an NPC", () => {
  const game = scenario(["N@N"]);
  const before = structuredClone(game.state);
  expect(game.execute({ type: "wait", actor: 2 })).toEqual({
    ok: false,
    reason: "command.notPlayer",
  });
  expect(game.state).toEqual(before);

  expect(game.execute({ type: "wait", actor: 1 })).toEqual({
    ok: true,
    events: [
      { type: "actorWaited", actor: 1, at: 0 },
      { type: "actorWaited", actor: 2, at: 0 },
      { type: "actorWaited", actor: 3, at: 0 },
    ],
  });
});

it("advances actors that precede the player at startup", () => {
  const map = asciiStart(["N@F"]);
  const player = map.location.entities[1];
  if (!player?.actor) {
    throw new Error("Missing test player.");
  }
  player.actor.nextActAt = 67;
  const game = createGame({ content: testContent, seed: "startup", start: map });

  expect(game.state.core.time).toBe(67);
  expect(game.state.location.entities[2]?.actor?.nextActAt).toBe(100);
  expect(game.state.location.entities[3]?.actor?.nextActAt).toBe(67);
  const result = game.execute({ type: "wait", actor: game.state.core.playerId });
  expect(result.ok && result.events.slice(0, 2)).toEqual([
    { type: "actorWaited", actor: 1, at: 67 },
    { type: "actorWaited", actor: 3, at: 67 },
  ]);
});

it("owns the input state and keeps mutable components independent per entity", () => {
  const start = asciiStart(["@.N"]);
  const player = start.location.entities[1];
  const neighbor = start.location.entities[2];
  if (!player?.actor || !neighbor) {
    throw new Error("Missing test actors.");
  }
  neighbor.actor = player.actor;

  const game = createGame({ content: testContent, seed: "copies", start });
  const result = game.execute({ type: "move", actor: 1, direction: "east" });
  expect(result.ok && result.events.map(({ actor, at }) => [actor, at])).toEqual([
    [1, 0],
    [2, 0],
  ]);
  expect(player.actor.nextActAt).toBe(0);
  expect(player.position).toEqual({ x: 0, y: 0 });
  start.location.tiles[1] = 1;
  expect(game.state.location.tiles[1]).toBe(0);
});

it("rejects initial actors occupying the same cell", () => {
  const start = asciiStart(["@N"]);
  const neighbor = start.location.entities[2];
  if (!neighbor) {
    throw new Error("Missing test actor.");
  }
  neighbor.position = { x: 0, y: 0 };

  expect(() => createGame({ content: testContent, seed: "overlap", start })).toThrow(
    "Starting actors occupy the same cell.",
  );
});

it("publishes the completed round once and keeps execution non-reentrant", () => {
  const game = scenario(["@F"]);
  const repeat: Command = { type: "wait", actor: 1 };
  const nested = vi.fn();
  const primary = vi.fn((events: readonly unknown[]) => {
    expect(game.state.core.time).toBeGreaterThanOrEqual(100);
    nested(game.execute(repeat));
    return events;
  });
  const survivor = vi.fn();
  const unsubscribe = game.subscribe(primary);
  game.subscribe(survivor);

  const result = game.execute(repeat);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(primary).toHaveBeenCalledExactlyOnceWith(result.events);
    expect(survivor).toHaveBeenCalledExactlyOnceWith(result.events);
  }
  expect(nested).toHaveBeenCalledExactlyOnceWith({ ok: false, reason: "command.inProgress" });

  unsubscribe();
  game.execute(repeat);
  expect(primary).toHaveBeenCalledOnce();
  expect(survivor).toHaveBeenCalledTimes(2);
  expect(game.state.core.time).toBe(200);
});

it("reports rejected commands and failed listeners while keeping diagnostics outside state", () => {
  const stop = vi.fn();
  const start = vi.fn(() => stop);
  const report = vi.fn();
  const game = scenario(["@#"], { profiler: { start }, debug: { report } });
  const failure = new Error("Test observer failed.");
  const survivor = vi.fn();
  game.subscribe(() => {
    throw failure;
  });
  game.subscribe(survivor);

  const rejected: Command = { type: "move", actor: 1, direction: "east" };
  const reason: RejectReason = "command.blockedTile";
  game.execute(rejected);
  expect(report).toHaveBeenCalledExactlyOnceWith({
    type: "commandRejected",
    command: rejected,
    reason,
  });
  expect(game.execute({ type: "wait", actor: 1 }).ok).toBe(true);
  expect(report).toHaveBeenLastCalledWith({ type: "listenerFailed", error: failure });
  expect(survivor).toHaveBeenCalledOnce();
  expect(start.mock.calls).toEqual([["game.fieldOfView"], ["game.execute"], ["game.execute"]]);
  expect(stop).toHaveBeenCalledTimes(3);
  const uninstrumented = scenario(["@#"]);
  uninstrumented.execute(rejected);
  uninstrumented.execute({ type: "wait", actor: 1 });
  expect(game.state).toEqual(uninstrumented.state);
});

it.each(["start", "stop"] as const)(
  "keeps the command and events when profiler %s fails",
  (phase) => {
    const failure = new Error("Test profiler failed.");
    const fail = () => {
      throw failure;
    };
    const report = vi.fn();
    const game = scenario(["@"], {
      profiler: { start: phase === "start" ? fail : () => fail },
      debug: { report },
    });
    expect(report).toHaveBeenCalledExactlyOnceWith({ type: "profilerFailed", error: failure });
    report.mockClear();
    const observer = vi.fn();
    game.subscribe(observer);

    const events = [{ type: "actorWaited", actor: 1, at: 0 }];
    expect(game.execute({ type: "wait", actor: 1 })).toEqual({ ok: true, events });
    expect(game.state.core.time).toBe(100);
    expect(observer).toHaveBeenCalledExactlyOnceWith(events);
    expect(report).toHaveBeenCalledExactlyOnceWith({ type: "profilerFailed", error: failure });
  },
);

it("exposes a deeply readonly, structured-cloneable state", () => {
  const game = scenario(["@.N"]);
  game.execute({ type: "move", actor: 1, direction: "east" });
  const clone = structuredClone(game.state);
  expect(clone).toEqual(game.state);
  expect(clone.location.tiles).toBeInstanceOf(Uint16Array);
  expect(clone.location.explored).toBeInstanceOf(Uint8Array);
  expect(Object.getOwnPropertyNames(game.state)).toEqual(["core", "location"]);
  expect(game.state.core.nextId).toBe(3);
  expect(game.state.core.activeLocationId).toBe(game.state.location.id);

  function typecheckOnly(game: Game) {
    // @ts-expect-error The clock is not mutable through the public view.
    game.state.core.time = 0;
    // @ts-expect-error The gameplay RNG's tuple is readonly.
    game.state.core.rng[0] = 0;
    // @ts-expect-error Individual elements of the grid are readonly.
    game.state.location.tiles[0] = 5;
    // @ts-expect-error The typed-array API cannot mutate live state.
    game.state.location.explored.fill(1);
    // @ts-expect-error A writable view of the same memory is not exposed.
    void game.state.location.tiles.subarray;
    // @ts-expect-error The mutable backing buffer is not exposed.
    void game.state.location.tiles.buffer;
    const actor = game.state.location.entities[1]?.actor;
    if (actor) {
      // @ts-expect-error Nested components are readonly as well.
      actor.nextActAt = 0;
    }
  }
  expectTypeOf(typecheckOnly).returns.toBeVoid();
});

it("replays the same command sequence with the same events and state hash", () => {
  const map = ["########", "#@.....#", "#...F..#", "#....S.#", "########"];
  const seed = "courier-02";
  const driver = new Rng(createRngState(deriveSeed(seed, "driver")));
  const commands = Array.from({ length: 500 }, (): Command => {
    if (driver.chance(20)) {
      return { type: "wait", actor: 1 };
    }
    return { type: "move", actor: 1, direction: driver.pick(DIRECTIONS) };
  });
  const first = scenario(map, { seed });
  const replay = scenario(map, { seed });
  const exploredBefore = [...first.state.location.explored].filter(Boolean).length;

  const recording = runScenario(first, commands);
  expect(runScenario(replay, commands)).toEqual(recording);
  expect(first.state).toEqual(replay.state);
  expect([...first.state.location.explored].filter(Boolean).length).toBeGreaterThan(exploredBefore);
  expect(recording.results.some((result) => !result.ok)).toBe(true);
  expect(
    recording.results.some(
      (result) => result.ok && result.events.some((event) => event.type === "actorMoved"),
    ),
  ).toBe(true);
  expect(recording.hash).toBe(stateHash(structuredClone(first.state)));

  const other = scenario(map, { seed: `${seed}-other` });
  const nextRandom = (game: Game) => new Rng([...game.state.core.rng]).uint32();
  expect(nextRandom(first)).toBe(nextRandom(replay));
  expect(nextRandom(first)).not.toBe(nextRandom(other));
});

it("profiles vision on movement and remembers cells after they leave view", () => {
  const start = vi.fn<(label: string) => () => void>(() => () => {});
  const game = scenario(["@.........."], { profiler: { start } });
  const origin = { x: 0, y: 0 };
  expect(game.isVisible(origin)).toBe(true);
  expect(game.isVisible({ x: 7, y: 0 })).toBe(false);
  expect(game.state.location.explored[7]).toBe(0);
  expect(game.state.core.log).toEqual([
    { key: "log.locationEntered", params: { location: "test.name" }, at: 0 },
  ]);

  game.execute({ type: "wait", actor: 1 });
  for (let step = 0; step < 5; step += 1) {
    const before = [...game.state.location.explored];
    expect(game.execute({ type: "move", actor: 1, direction: "east" }).ok).toBe(true);
    expect(
      before.every((cell, index) => cell === 0 || game.state.location.explored[index] === 1),
    ).toBe(true);
  }
  expect(game.isVisible(origin)).toBe(false);
  expect(game.state.location.explored[0]).toBe(1);
  expect(game.isVisible({ x: 7, y: 0 })).toBe(true);
  expect(game.state.location.explored[7]).toBe(1);
  expect(game.isVisible({ x: -1, y: 1 })).toBe(false);
  expect(start.mock.calls.filter(([label]) => label === "game.fieldOfView")).toHaveLength(6);
});
