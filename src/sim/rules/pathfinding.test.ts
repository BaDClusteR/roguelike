import { expect, it } from "vitest";
import { step } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex } from "../core/grid";
import { distanceMap, findPath } from "./pathfinding";

const grid = { width: 5, height: 5 };
const start = { x: 0, y: 2 };
const goal = { x: 4, y: 2 };
const passable = ({ x, y }: Point) => (x !== 2 || y === 4) && !(x === 1 && y === 3);

it("finds the shortest eight-direction route around walls and another actor", () => {
  const path = findPath(grid, start, goal, passable, 30);
  expect(path).toHaveLength(5);
  let point = start;
  for (const direction of path ?? []) {
    point = step(point, direction);
    expect(passable(point)).toBe(true);
  }
  expect(point).toEqual(goal);
});

it("stops at its exploration budget and cannot cross an enclosed partition", () => {
  expect(findPath(grid, start, goal, passable, 2)).toBeUndefined();
  expect(findPath(grid, start, goal, ({ x }) => x !== 2, 50)).toBeUndefined();
  expect(findPath(grid, start, start, passable, 0)).toEqual([]);
});

it("measures distance around obstacles, with the threat cell as a seed", () => {
  const canEnter = (point: Point) => passable(point) && point !== start;
  const distances = distanceMap(grid, start, canEnter, 7);
  expect(distances.get(cellIndex(start, grid.width))).toBe(0);
  expect(distances.get(cellIndex(goal, grid.width))).toBe(5);
  expect(distances.has(cellIndex({ x: 1, y: 3 }, grid.width))).toBe(false);
  expect(distanceMap(grid, start, canEnter, 4).has(cellIndex(goal, grid.width))).toBe(false);
});
