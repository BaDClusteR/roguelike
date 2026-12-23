import { expect, it } from "vitest";
import { chebyshevDistance } from "../core/geometry";
import { cellIndex, isInBounds } from "../core/grid";
import { hasLineOfSight } from "../rules/terrain";
import { isChokepoint, planTactics } from "./tactics";
import type { TacticsContext } from "./tactics";

function map(rows: readonly string[], overrides: Partial<TacticsContext> = {}): TacticsContext {
  const grid = { width: rows[0]!.length, height: rows.length };
  const values = rows.join("");
  const find = (symbol: string) => {
    const index = values.indexOf(symbol);
    return { x: index % grid.width, y: Math.floor(index / grid.width) };
  };
  const enemy = find("@");
  const canEnter: TacticsContext["canEnter"] = (point) =>
    isInBounds(grid, point) && values[cellIndex(point, grid.width)] !== "#";
  return {
    at: 100,
    grid,
    actor: 2,
    position: find("c"),
    target: { id: 1, position: enemy },
    packmates: [],
    allies: [],
    enemyArmed: true,
    enemyBusy: false,
    armed: false,
    canEnter,
    lit: () => false,
    exposed: (point) => hasLineOfSight(enemy, point, (cell) => !canEnter(cell)),
    spotted: (point) => chebyshevDistance(point, enemy) <= 3,
    canShoot: () => false,
    covered: () => false,
    chokepoint: (point) => isChokepoint(grid, point, canEnter),
    nearWall: () => true,
    ...overrides,
  };
}

it("seeks reachable cover against a distant firearm and falls back in a bare corridor", () => {
  const rules = { breakLineOfFire: { reach: 3, search: 3 } };
  const open = map([".........", "..#......", "@.....c..", "........."]);
  const plan = planTactics(rules, open);
  expect(plan.command?.type).toBe("move");
  expect(plan.goal && open.exposed(plan.goal)).toBe(false);
  expect(planTactics(rules, map(["@.....c.."])).command).toBeUndefined();
});

it("stays outside recognition range unless the target is occupied", () => {
  const context = map(["@...c...."]);
  expect(planTactics({ stalk: true }, context)).toMatchObject({
    behavior: "stalk",
    command: { type: "wait" },
  });
  expect(planTactics({ stalk: true }, { ...context, enemyBusy: true }).command).toBeUndefined();
});

it("waits behind a corner for a limited time and then drops the old trail", () => {
  const rules = { ambush: { search: 4, ticks: 200 } };
  const context = map([".@.c....."], {
    target: undefined,
    lastSeen: { x: 1, y: 0 },
    exposed: ({ x }) => x < 3,
  });
  const initial = planTactics(rules, context);
  expect(initial).toMatchObject({
    command: { type: "wait" },
    memory: { ambush: { point: context.position, until: 300 } },
  });
  expect(planTactics(rules, { ...context, memory: initial.memory, at: 300 })).toMatchObject({
    forgetTarget: true,
    memory: {},
  });
});

it("retreats after a strike and holds a clear firing position when armed", () => {
  const retreat = map(["@..c....."], {
    memory: { retreat: { from: { x: 0, y: 0 }, until: 400 } },
  });
  expect(planTactics({ hitAndRun: { ticks: 300 } }, retreat)).toMatchObject({
    behavior: "hitAndRun",
    command: { type: "move", direction: "east" },
  });
  const armed = map(["@......c."], { armed: true, canShoot: ({ x }) => x === 7 });
  expect(planTactics({ holdPosition: { search: 2 } }, armed)).toMatchObject({
    behavior: "holdPosition",
    goal: { x: 7, y: 0 },
    command: undefined,
  });
});

it("returns an armed observer to its assigned firing lane if it loses the shot", () => {
  const context = map(["@......c."], { armed: true, canShoot: ({ x }) => x === 6 });
  expect(planTactics({ holdPosition: { search: 2 } }, context)).toMatchObject({
    command: { type: "move", direction: "west" },
  });
});

it("does not wait for a pack that is not there: a lone rat hovers out of reach", () => {
  const rules = { pack: { rally: 6, engage: 3, minimum: 2 } };
  // Seed E18B-0AA9: the only rat on the map stood still forever, waiting for company.
  expect(planTactics(rules, map(["@.......c"])).command).toMatchObject({
    type: "move",
    direction: "west",
  });
  expect(planTactics(rules, map(["@.c......"])).command).toMatchObject({
    type: "move",
    direction: "east",
    intent: "flee",
  });
  // Cornered, it has no plan of its own: the ordinary bite follows.
  expect(planTactics(rules, map(["#c@......"])).command).toBeUndefined();
  // Two rats side by side and nobody else to come: they do not freeze either.
  expect(
    planTactics(rules, map(["@.......c"], { packmates: [{ x: 7, y: 0 }] })).command?.type,
  ).toBe("move");
  // With a third rat further off they still gather first.
  expect(planTactics(rules, map(["@....c...."], { packmates: [{ x: 9, y: 0 }] }))).toMatchObject({
    behavior: "pack",
    goal: { x: 9, y: 0 },
  });
});
