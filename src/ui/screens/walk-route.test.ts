import { expect, it } from "vitest";
import { depotContent } from "../../content/depot";
import { step } from "../../sim/core/geometry";
import type { Point } from "../../sim/core/geometry";
import { createGame } from "../../sim/game";
import { asciiStart } from "../../sim/testing/scenario";
import { walkRoute } from "./walk-route";

const legend = {
  "@": { tile: 0, creature: "creature.courier", player: true },
  ".": { tile: 0 },
  "#": { tile: 1 },
} as const;

function cells(rows: readonly string[], to: Point): Point[] {
  const start = asciiStart(rows, legend);
  // The whole map is known: unknown cells would let the route through the walls.
  start.location.explored.fill(1);
  const game = createGame({ start, content: depotContent, seed: "route" });
  const from = game.state.location.entities[1]!.position!;
  const route = walkRoute(game, depotContent, from, to, new Set());
  let at = from;
  return (route ?? []).map((direction) => (at = step(at, direction)));
}

it("walks straight up a corridor past a side opening instead of stepping into it and back", () => {
  const route = cells(
    ["#######", "#.....#", "#.#####", "#..####", "#.#####", "#.#####", "#@#####"],
    { x: 5, y: 1 },
  );
  expect(route.at(-1)).toEqual({ x: 5, y: 1 });
  expect(route).not.toContainEqual({ x: 2, y: 3 });
  expect(route.slice(0, 4).map(({ x }) => x)).toEqual([1, 1, 1, 1]);
});
