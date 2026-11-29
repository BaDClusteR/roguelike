import { expect, it } from "vitest";
import type { Entity } from "../state/state";
import { actionCost, nextActor } from "./time";

it("rounds action costs to ticks and gives even very fast actors a positive cost", () => {
  expect(actionCost("move", 150)).toBe(67);
  expect(actionCost("wait", 50)).toBe(200);
  expect(actionCost("move", 100_000)).toBe(1);
});

it("compares IDs on equal ticks independently of record iteration order", () => {
  const first: Entity = { id: 8_000_000_001, actor: { nextActAt: 30 } };
  const later: Entity = { id: 2, actor: { nextActAt: 31 } };
  const sameTick: Entity = { id: 8_000_000_002, actor: { nextActAt: 30 } };
  const item: Entity = { id: 1 };
  const entities = {
    [item.id]: item,
    [later.id]: later,
    [sameTick.id]: sameTick,
    [first.id]: first,
  };

  expect(nextActor(entities)).toBe(first);
  expect(nextActor({ [item.id]: item })).toBeUndefined();
});
