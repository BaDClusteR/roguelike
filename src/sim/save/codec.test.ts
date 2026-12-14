import { expect, it } from "vitest";
import { loadGame } from "../game";
import { testContent } from "../testing/scenario";
import { decodeSave, encodeSave } from "./codec";
import { SAVE_VERSION } from "./types";
import example from "./examples/v1.json?raw";
import withSmoke from "./examples/v2.json?raw";
import withCombat from "./examples/v3.json?raw";
import withScript from "./examples/v5.json?raw";
import statistics from "./examples/v36.json?raw";

it("loads the version-one fixture and round-trips both kinds of typed array", () => {
  const result = decodeSave(example, testContent);
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  const { name, snapshot } = result.value;
  expect(snapshot.core.statistics).toMatchObject({ steps: 0, saves: 0 });
  const game = loadGame(snapshot, testContent);
  expect(game.snapshot()).toEqual(snapshot);
  expect(decodeSave(encodeSave(name, snapshot), testContent)).toEqual(result);
  expect(game.execute({ type: "move", actor: 1, direction: "east" }).ok).toBe(true);
});

it("restores recorded statistics and rejects invalid counters", () => {
  const saved = decodeSave(statistics, testContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  expect(saved.value.snapshot.core.statistics).toMatchObject({ steps: 1, saves: 2 });
  expect(decodeSave(encodeSave(saved.value.name, saved.value.snapshot), testContent)).toEqual(
    saved,
  );
  expect(decodeSave(statistics.replace('"saves": 2', '"saves": -1'), testContent).ok).toBe(false);
});

it.each([
  "",
  '{"saveVersion":1}',
  example.replace('"AQE="', '"?"'),
  example.replace('"AQE="', '"AQ=="'),
  example.replace('"nextId": 2', '"nextId": 1'),
  example.replace('"activeLocationId": "test"', '"activeLocationId": "missing"'),
  example.replace('"actor":', '"bleeding": { "until": 100 }, "actor":'),
  example.replace('"actor":', '"equipment": { "hand": 42 }, "actor":'),
  withSmoke.replace('"density": 78', '"density": 101'),
  withSmoke.replace('"until": 2400', '"until": 6001'),
  withSmoke.replace(/("smoke":\s*\{\s*)"1"/u, '$1"2"'),
  withCombat.replace('"stacks": 2', '"stacks": 3'),
  withScript.replace('"enterZone"', '"unknown"'),
  withScript.replace('"setFlag"', '"unknown"'),
  withScript.replace('"test.passed": true', '"test.passed": []'),
])("rejects broken portable state", (input) => {
  expect(decodeSave(input, testContent)).toEqual({ ok: false, reason: "save.invalid" });
});

it("reports a newer version independently of its internal schema", () => {
  expect(
    decodeSave(
      JSON.stringify({ saveVersion: SAVE_VERSION + 1, name: "future", snapshot: false }),
      testContent,
    ),
  ).toEqual({
    ok: false,
    reason: "save.newerVersion",
  });
});

it("round-trips aim, morale and victory credit", () => {
  const restored = decodeSave(withCombat, testContent);
  if (!restored.ok) {
    throw new Error(restored.reason);
  }
  const game = loadGame(restored.value.snapshot, testContent);
  expect(game.state.location.entities[1]?.combat?.aim).toEqual({ target: 2, stacks: 2 });
  expect(game.state.location.entities[2]?.combat).toEqual({
    morale: "surrender",
    victoryAwarded: true,
  });
  expect(decodeSave(encodeSave("fixture", game.snapshot()), testContent)).toEqual(restored);
});

it("restores smoke density and expiry from version two and saves them back", () => {
  const restored = decodeSave(withSmoke, testContent);
  if (!restored.ok) {
    throw new Error(restored.reason);
  }
  const game = loadGame(restored.value.snapshot, testContent);
  expect(game.state.location.smoke?.[1]).toEqual({ density: 78, until: 2400 });
  expect(decodeSave(encodeSave("fixture", game.snapshot()), testContent)).toEqual(restored);
});

it("keeps script flags and reconciles a fired trigger from the version-five fixture", () => {
  const restored = decodeSave(withScript, testContent);
  if (!restored.ok) {
    throw new Error(restored.reason);
  }
  const game = loadGame(restored.value.snapshot, testContent);
  expect(game.state.core.flags).toEqual({ "test.passed": true });
  expect(decodeSave(encodeSave("fixture", game.snapshot()), testContent)).toEqual(restored);
  const result = game.execute({ type: "move", actor: 1, direction: "east" });
  expect(result).toMatchObject({ ok: true, events: [{ type: "actorMoved" }] });
});
