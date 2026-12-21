import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { tileAt } from "../sim/rules/terrain";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import leakingSink from "../sim/save/examples/v48.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const actor = 1;
const tileOf = (id: string) => content.tiles.findIndex((tile) => tile.id === id);
const text = createTranslator("ru", ruMessages, ruLexicon);

function room(seed: string, thing: string, object?: "object.traceBarricade" | "object.staffSafe") {
  const start = asciiStart(["......", "..@s..", "......", "......"], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    s: { tile: tileOf(thing) },
    ".": { tile: 0 },
  });
  if (object) {
    start.location.entities[50] = {
      id: 50,
      object,
      position: { x: 3, y: 1 },
      ...(object === "object.staffSafe" && { container: true, inventory: { items: [] } }),
    };
  }
  return createGame({ content, start, seed });
}

const sink = { x: 3, y: 1 };
const count = (game: Game, id: string) =>
  [...game.state.location.tiles].filter((tile) => tile === tileOf(id)).length;

function strikeUntilBroken(game: Game, id: string) {
  let blows = 0;
  while (tileAt(content, game.state.location, sink)?.id === id) {
    expect(game.execute({ type: "attack", actor, target: sink }).ok).toBe(true);
    blows += 1;
    expect(blows).toBeLessThan(40);
  }
  return blows;
}

const wait = (game: Game, seconds: number) => {
  for (let i = 0; i < seconds; i += 1) {
    expect(game.execute({ type: "wait", actor }).ok).toBe(true);
  }
};

it("breaks a sink: shards fly, a drop, several drops and a puddle follow, then it is dry", () => {
  const recording = recordGame(room("sink", "tile.sink"));
  const { game } = recording;
  strikeUntilBroken(game, "tile.sink");
  expect(tileAt(content, game.state.location, sink)?.id).toBe("tile.sinkLeaking");
  expect(count(game, "tile.sinkShards")).toBe(3);
  const wet = () =>
    ["tile.waterDrop", "tile.waterDrops", "tile.puddle"].map((id) => count(game, id));
  expect(wet()).toEqual([0, 0, 0]);
  const started = game.state.core.time;
  wait(game, 9);
  expect(wet()).toEqual([1, 0, 0]);

  const middle = decodeSave(encodeSave("leak", game.snapshot()), content);
  if (!middle.ok) {
    throw new Error(middle.reason);
  }
  const loaded = loadGame(middle.value.snapshot, content);
  for (const run of [game, loaded]) {
    while (run.state.location.leaks) {
      wait(run, 1);
    }
  }
  expect(stateHash(loaded.state)).toEqual(stateHash(game.state));
  expect(game.state.core.time - started).toBeGreaterThanOrEqual(16 * 8 * TICKS_PER_SECOND);
  expect(tileAt(content, game.state.location, sink)?.id).toBe("tile.sinkBroken");
  expect(count(game, "tile.puddle")).toBeGreaterThan(0);
  const replayed = replayScenario((seed) => room(seed, "tile.sink"), recording.replay());
  expect(replayed.hash).toEqual(stateHash(game.state));
});

it("lets water out past the shards when a sink in a corner has them all around it", () => {
  const start = asciiStart(["s@...", ".....", "....."], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    s: { tile: tileOf("tile.sink") },
    ".": { tile: 0 },
  });
  const game = createGame({ content, start, seed: "corner" });
  while (tileAt(content, game.state.location, { x: 0, y: 0 })?.id === "tile.sink") {
    expect(game.execute({ type: "attack", actor, target: { x: 0, y: 0 } }).ok).toBe(true);
  }
  expect(count(game, "tile.sinkShards")).toBe(3);
  while (game.state.location.leaks) {
    wait(game, 1);
  }
  expect(count(game, "tile.puddle")).toBeGreaterThan(0);
});

it("paints water like blood: drops color the floor, a puddle fills its cell", () => {
  const colors = ["tile.waterDrop", "tile.waterDrops", "tile.puddle"].map((id) => {
    const term = new MemoryTerminal(80, 25);
    const stack = new ScreenStack(term, (draw) => draw());
    stack.push(createWorldScreen(stack, room(id, id), content, text));
    const rows = term.toText().split("\n");
    const y = rows.findIndex((row) => row.includes("@."));
    const cell = term.cellAt(rows[y]!.indexOf("@") + 1, y)!;
    return [cell.ch, cell.fg, cell.bg];
  });
  expect(colors).toEqual([
    [".", "regionWater", "background"],
    [".", "rain", "background"],
    [".", "rain", "waterPool"],
  ]);
});

it("shows a drop falling from the broken sink", () => {
  const game = room("drip", "tile.sink");
  strikeUntilBroken(game, "tile.sink");
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let paint: ((progress: number | undefined) => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, content, text, {
      animateFire(callback) {
        paint = callback;
        return () => {
          paint = undefined;
        };
      },
    }),
  );
  expect(paint).toBeDefined();
});

it("breaks a barricade by hand, loudly and not at once", () => {
  const game = room("barricade", "tile.traceBarricade", "object.traceBarricade");
  expect(game.execute({ type: "move", actor, direction: "east" })).toMatchObject({
    ok: false,
    reason: "command.blockedTile",
  });
  expect(strikeUntilBroken(game, "tile.traceBarricade")).toBeGreaterThan(3);
  expect(game.state.location.entities[50]).toBeUndefined();
  expect(game.execute({ type: "move", actor, direction: "east" }).ok).toBe(true);
});

it("opens a safe with a step and never lets anybody stand on it", () => {
  const game = room("safe", "tile.floor", "object.staffSafe");
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  expect(game.execute({ type: "move", actor, direction: "east" })).toMatchObject({
    ok: false,
    reason: "command.blockedTile",
  });
  stack.handle({ type: "move", direction: "east" });
  expect(game.state.core.interaction).toEqual({ kind: "transfer", npcId: 50 });
});

it("reads a save with running water", () => {
  const saved = decodeSave(leakingSink, content);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const game = loadGame(saved.value.snapshot, content);
  expect(Object.values(game.state.location.leaks!)).toHaveLength(1);
  while (game.state.location.leaks) {
    wait(game, 1);
  }
  expect(tileAt(content, game.state.location, sink)?.id).toBe("tile.sinkBroken");
  const location = { ...saved.value.snapshot.locations[0]!, leaks: { 9: { at: 0, left: 0 } } };
  const broken = { ...saved.value.snapshot, locations: [location] };
  expect(decodeSave(encodeSave("broken", broken), content).ok).toBe(false);
});

it("sleeps on a couch, but not beside it, not next to an enemy and not with the dead", () => {
  const onto = (game: Game) => {
    game.execute({ type: "move", actor, direction: "east" });
    return game;
  };
  expect(room("couch", "tile.couch").execute({ type: "sleep", actor })).toMatchObject({
    ok: false,
    reason: "command.noBed",
  });
  expect(onto(room("couch", "tile.couch")).execute({ type: "sleep", actor }).ok).toBe(true);
  expect(room("couch", "tile.sink").execute({ type: "sleep", actor })).toMatchObject({
    ok: false,
    reason: "command.noBed",
  });
  const taken = onto(room("couch", "tile.couch")).snapshot();
  taken.locations[0]!.corpses = {
    70: { templateId: "creature.rat", position: { ...sink }, stage: "fresh" } as never,
  };
  taken.core.nextId = 71;
  expect(loadGame(taken, content).execute({ type: "sleep", actor })).toMatchObject({
    ok: false,
    reason: "command.bedTaken",
  });
  const guarded = onto(room("couch", "tile.couch"));
  const start = guarded.snapshot();
  start.locations[0]!.entities[60] = {
    id: 60,
    templateId: "creature.mutant",
    faction: "faction.mutants",
    position: { x: 5, y: 3 },
    actor: { nextActAt: start.core.time + 1 },
    health: { hp: 10 },
  };
  start.locations[0]!.entities[actor]!.faction = "faction.courier";
  start.core.nextId = 61;
  expect(loadGame(start, content).execute({ type: "sleep", actor })).toMatchObject({
    ok: false,
    reason: "command.restThreat",
  });
});
