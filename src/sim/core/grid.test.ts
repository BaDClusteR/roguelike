import { expect, it } from "vitest";
import { cellIndex, cellPoint, isInBounds, neighbors } from "./grid";

it("round-trips all cells of a rectangular grid in row-major order", () => {
  const grid = { width: 4, height: 3 };
  const points = Array.from({ length: 12 }, (_, index) => cellPoint(index, grid.width));
  expect(points[4]).toEqual({ x: 0, y: 1 });
  expect(points[11]).toEqual({ x: 3, y: 2 });
  expect(points.every((point) => isInBounds(grid, point))).toBe(true);
  expect(points.map((point) => cellIndex(point, grid.width))).toEqual([...points.keys()]);
  expect(isInBounds(grid, { x: 4, y: 0 })).toBe(false);
  expect(isInBounds(grid, { x: 0, y: 3 })).toBe(false);
  expect(isInBounds(grid, { x: -1, y: 0 })).toBe(false);
  expect(isInBounds(grid, { x: 1.5, y: 0 })).toBe(false);
});

it("returns the eight neighbors clockwise, clipping to the map edges", () => {
  const grid = { width: 3, height: 3 };
  expect(neighbors(grid, { x: 1, y: 1 })).toEqual([
    { x: 1, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 1 },
    { x: 2, y: 2 },
    { x: 1, y: 2 },
    { x: 0, y: 2 },
    { x: 0, y: 1 },
    { x: 0, y: 0 },
  ]);
  expect(neighbors(grid, { x: 0, y: 0 })).toEqual([
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ]);
  expect(neighbors({ width: 1, height: 1 }, { x: 0, y: 0 })).toEqual([]);
});
