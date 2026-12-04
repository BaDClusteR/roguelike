import { expect, it } from "vitest";
import { crtSourcePoint, glassInset, interferenceOpacity } from "./crt-display";
import { calculateGrid, gridCellAt } from "./grid-layout";

it("bends the frame farther inward at the corners than at the center of each edge", () => {
  expect(glassInset(1100, 700, 0)).toBeGreaterThan(glassInset(1100, 700, 350));
  expect(glassInset(700, 1100, 0)).toBeGreaterThan(glassInset(700, 1100, 550));
});

it.each([1, 2])("maps clicks on the bent image back to the same grid cells at DPR %s", (dpr) => {
  const layout = calculateGrid(1050, 630, dpr, 10, 19);
  const { width, height, cols, rows, left, top, cellWidth, cellHeight } = layout;

  for (const x of [0, 1, cols >> 1, cols - 2, cols - 1]) {
    for (const y of [0, 1, rows >> 1, rows - 2, rows - 1]) {
      const px = left + (x + 0.5) * cellWidth;
      const py = top + (y + 0.5) * cellHeight;
      const insetX = glassInset(width, height, py);
      const curvedX = insetX + (px * (width - 2 * insetX)) / width;
      const insetY = glassInset(height, width, curvedX);
      const curvedY = insetY + (py * (height - 2 * insetY)) / height;
      const source = crtSourcePoint(width, height, curvedX, curvedY);
      expect(gridCellAt(layout, source.x, source.y)).toEqual({ x, y });
    }
  }

  const bezel = crtSourcePoint(width, height, 1, 1);
  expect(gridCellAt(layout, bezel.x, bezel.y)).toBeUndefined();
});

it("crossfades adjacent rows and eases into transparency at the edge of the band", () => {
  const radius = 1.1;
  expect(interferenceOpacity(4, 4.5, radius)).toBeCloseTo(0.16);
  expect(interferenceOpacity(4, 4.9, radius)).toBeGreaterThan(interferenceOpacity(5, 4.9, radius));
  expect(interferenceOpacity(4, 5, radius)).toBeCloseTo(interferenceOpacity(5, 5, radius));
  expect(interferenceOpacity(5, 5.1, radius)).toBeGreaterThan(interferenceOpacity(4, 5.1, radius));
  expect(interferenceOpacity(3, 5, radius)).toBe(0);
  expect(interferenceOpacity(6, 5, radius)).toBe(0);
  const edge = 4.5 + radius;
  const nearEdge = interferenceOpacity(4, edge - 0.01, radius);
  expect(nearEdge).toBeGreaterThan(0);
  expect(nearEdge).toBeLessThan(0.0001);
  expect(interferenceOpacity(4, edge + 0.01, radius)).toBe(0);
});
