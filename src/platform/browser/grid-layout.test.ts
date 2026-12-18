import { expect, it } from "vitest";
import { calculateGrid, gridCellAt } from "./grid-layout";

it.each([
  [1, 803, 503, 10, 20, 1],
  [2, 1606, 1006, 20, 40, 3],
])(
  "centers the grid in whole physical pixels at DPR %s",
  (dpr, width, height, cellWidth, cellHeight, margin) => {
    expect(calculateGrid(803, 503, dpr, 10, 20)).toEqual({
      width,
      height,
      cols: 80,
      rows: 25,
      cellWidth,
      cellHeight,
      left: margin,
      top: margin,
    });
  },
);

it("rounds the measured cell and viewport at a fractional DPR before layout", () => {
  expect(calculateGrid(800.5, 500.2, 1.25, 9.6, 18.5)).toEqual({
    width: 1001,
    height: 625,
    cols: 83,
    rows: 27,
    cellWidth: 12,
    cellHeight: 23,
    left: 2,
    top: 2,
  });
});

it("converts pixels to cells without treating the margins or outer edges as cells", () => {
  const layout = calculateGrid(803, 503, 2, 10, 20);
  expect(gridCellAt(layout, 2, 3)).toBeUndefined();
  expect(gridCellAt(layout, 3, 2)).toBeUndefined();
  expect(gridCellAt(layout, 3, 3)).toEqual({ x: 0, y: 0 });
  expect(gridCellAt(layout, 23, 43)).toEqual({ x: 1, y: 1 });
  expect(gridCellAt(layout, 1602, 1002)).toEqual({ x: 79, y: 24 });
  expect(gridCellAt(layout, 1603, 1002)).toBeUndefined();
  expect(gridCellAt(layout, 1602, 1003)).toBeUndefined();
});

it("expands the canvas to the minimum grid at the selected cell size", () => {
  const minimum = { minCols: 80, minRows: 25 };
  const grid = calculateGrid(320, 200, 1.25, 9.6, 18.5, minimum);
  expect(grid).toMatchObject({ width: 960, height: 575, cols: 80, rows: 25, left: 0, top: 0 });
  expect(gridCellAt(grid, 959, 574)).toEqual({ x: 79, y: 24 });
  expect(calculateGrid(1010, 200, 1, 10, 20, minimum)).toMatchObject({ cols: 101, rows: 25 });
  expect(calculateGrid(320, 620, 1, 10, 20, minimum)).toMatchObject({ cols: 80, rows: 31 });
});
