import { expect, it } from "vitest";
import { boxRectangles } from "./box-drawing";

it.each([
  ["─", "lr"],
  ["│", "ud"],
  ["┌", "rd"],
  ["┐", "ld"],
  ["└", "ru"],
  ["┘", "lu"],
  ["├", "rud"],
  ["┤", "lud"],
  ["┬", "lrd"],
  ["┴", "lru"],
  ["┼", "lrud"],
  ["━", "lr"],
  ["┃", "ud"],
  ["█", "lrud"],
])("draws %s up to the matching cell edges at each density", (ch, edges) => {
  for (const dpr of [1, 1.5, 2]) {
    const width = Math.round(9 * dpr);
    const height = Math.round(19 * dpr);
    const rectangles = boxRectangles(ch, width, height, dpr)!;
    expect(rectangles.length).toBeGreaterThan(0);
    const touched = [
      rectangles.some(({ x }) => x === 0) ? "l" : "",
      rectangles.some(({ x, width: span }) => x + span === width) ? "r" : "",
      rectangles.some(({ y }) => y === 0) ? "u" : "",
      rectangles.some(({ y, height: span }) => y + span === height) ? "d" : "",
    ].join("");
    expect(touched).toBe(edges);
    expect(
      rectangles.every(
        ({ x, y, width: w, height: h }) =>
          x >= 0 &&
          y >= 0 &&
          x + w <= width &&
          y + h <= height &&
          [x, y, w, h].every(Number.isInteger),
      ),
    ).toBe(true);
  }
});

it("joins a horizontal stroke and right corner and uses bold strokes and solid blocks", () => {
  const [horizontal] = boxRectangles("─", 11, 19, 2)!;
  const [corner] = boxRectangles("┐", 11, 19, 2)!;
  expect(corner).toMatchObject({ x: 0, y: horizontal?.y, height: horizontal?.height });
  expect(horizontal?.width).toBe(11);
  expect(boxRectangles("━", 11, 19, 2)).toEqual([{ x: 0, y: 7, width: 11, height: 5 }]);
  expect(boxRectangles("█", 11, 19, 2)).toEqual([{ x: 0, y: 0, width: 11, height: 19 }]);
  expect(boxRectangles("?", 11, 19, 2)).toBeUndefined();
});
