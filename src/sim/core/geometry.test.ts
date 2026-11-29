import { expect, it } from "vitest";
import { bresenhamLine, chebyshevDistance } from "./geometry";

it.each([
  { to: { x: 4, y: -2 }, distance: 0 },
  { to: { x: 4, y: 3 }, distance: 5 },
  { to: { x: -2, y: 2 }, distance: 6 },
])("counts diagonal and straight steps from (4, -2) to $to", ({ to, distance }) => {
  expect(chebyshevDistance({ x: 4, y: -2 }, to)).toBe(distance);
});

it("keeps Bresenham tie cells symmetric and returns them in travel order", () => {
  const from = { x: 0, y: 0 };
  const to = { x: 4, y: 2 };
  const line = [from, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 2 }, to];
  expect(bresenhamLine(from, to)).toEqual(line);
  expect(bresenhamLine(to, from)).toEqual([...line].reverse());
  expect(bresenhamLine(from, from)).toEqual([from]);
});
