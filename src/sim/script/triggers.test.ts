import { expect, it } from "vitest";
import { createGame } from "../game";
import { asciiStart, testContent } from "../testing/scenario";
import type { Condition, Trigger } from "./types";

it("stops a recursive spawn chain and reports every spawn it committed", () => {
  const base = asciiStart(["@.................................................."]);
  const triggers: Trigger[] = [
    {
      id: "loop",
      on: { type: "enterZone", zone: "crowd" },
      do: [{ type: "spawn", creature: "creature.normal", at: "crowd" }],
    },
  ];
  const start = {
    ...base,
    location: {
      ...base.location,
      zones: { crowd: { x: 1, y: 0, width: 50, height: 1 } },
      triggers,
    },
  };
  const game = createGame({ start, seed: "loop", allowDevCommands: true, content: testContent });
  const result = game.execute({ type: "dev.trigger", actor: 1, trigger: "loop" });
  expect(result.ok).toBe(true);
  if (!result.ok) {
    return;
  }
  const spawned = result.events.filter(({ type }) => type === "actorSpawned");
  expect(spawned.length).toBeGreaterThan(1);
  expect(spawned.length).toBeLessThan(50);
  expect(spawned.length).toBe(Object.keys(game.state.location.entities).length - 1);
  expect(result.events.filter(({ type }) => type === "scriptError")).toEqual([
    expect.objectContaining({ type: "scriptError", reason: "limit" }),
  ]);
  expect(game.state.core.log.at(-1)?.key).toBe("log.script.limit");
});

it.each([
  [{ type: "locationEntered" }, { type: "unknown" }, /unknown or invalid condition/u],
  [{ type: "unknown" }, undefined, /unknown trigger event/u],
  [{ type: "actorDied", tag: "missing" }, undefined, /unknown actor tag/u],
  [{ type: "enterZone", zone: "missing" }, undefined, /unknown entry cell or zone/u],
])("rejects invalid script data at game creation", (on, condition, error) => {
  const base = asciiStart(["@."]);
  const triggers: Trigger[] = [
    { id: "broken", on: on as Trigger["on"], if: condition as Condition, do: [] },
  ];
  const start = { ...base, location: { ...base.location, triggers } };
  expect(() => createGame({ start, seed: "invalid", content: testContent })).toThrow(error);
});
