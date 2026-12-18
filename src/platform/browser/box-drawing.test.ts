import { expect, it } from "vitest";
import { boxRectangles, quarterRectangles } from "./box-drawing";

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
  ["═", "lr"],
  ["║", "ud"],
  ["╔", "rd"],
  ["╗", "ld"],
  ["╚", "ru"],
  ["╝", "lu"],
  ["╠", "rud"],
  ["╣", "lud"],
  ["╦", "lrd"],
  ["╩", "lru"],
  ["╬", "lrud"],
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

it("joins the two rails at the corner without overlapping translucent pixels", () => {
  const width = 9;
  const height = 19;
  const draw = (ch: string) => {
    const pixels = new Uint8Array(width * height);
    for (const rectangle of boxRectangles(ch, width, height, 1) ?? []) {
      for (let y = rectangle.y; y < rectangle.y + rectangle.height; y += 1) {
        for (let x = rectangle.x; x < rectangle.x + rectangle.width; x += 1) {
          pixels[y * width + x]! += 1;
        }
      }
    }
    expect(pixels.every((value) => value <= 1)).toBe(true);
    return pixels;
  };
  const corner = draw("╔");
  const horizontal = draw("═");
  const vertical = draw("║");
  const edge = [8, 17, 26, 35, 44, 53, 62, 71, 80, 89, 98, 107, 116, 125, 134, 143, 152, 161, 170];
  expect(edge.map((index) => corner[index])).toEqual(edge.map((index) => horizontal[index]));
  expect(corner.slice(-width)).toEqual(vertical.slice(0, width));
  expect(corner.slice(8 * width, 11 * width)).toEqual(
    Uint8Array.from([
      0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 1,
    ]),
  );
});

it("joins a horizontal stroke and right corner and uses bold strokes and solid blocks", () => {
  const [horizontal] = boxRectangles("─", 11, 19, 2)!;
  const [corner] = boxRectangles("┐", 11, 19, 2)!;
  expect(corner).toMatchObject({ x: 0, y: horizontal?.y, height: horizontal?.height });
  expect(horizontal?.width).toBe(11);
  expect(boxRectangles("━", 11, 19, 2)).toEqual([{ x: 0, y: 7, width: 11, height: 5 }]);
  expect(boxRectangles("█", 11, 19, 2)).toEqual([{ x: 0, y: 0, width: 11, height: 19 }]);
  expect(boxRectangles("▌", 11, 19, 2)).toEqual([{ x: 0, y: 0, width: 6, height: 19 }]);
  expect(boxRectangles("▐", 11, 19, 2)).toEqual([{ x: 6, y: 0, width: 5, height: 19 }]);
  expect(boxRectangles("▀", 11, 19, 2)).toEqual([{ x: 0, y: 0, width: 11, height: 10 }]);
  expect(boxRectangles("▄", 11, 19, 2)).toEqual([{ x: 0, y: 10, width: 11, height: 9 }]);
  expect(boxRectangles("?", 11, 19, 2)).toBeUndefined();
});

it("splits a cell into quarters that cover it without overlaps", () => {
  const area = (quarters: number) =>
    quarterRectangles(quarters, 11, 23).reduce((sum, { width, height }) => sum + width * height, 0);
  expect(area(0b1111)).toBe(11 * 23);
  expect(area(0b0011) + area(0b1100)).toBe(11 * 23);
  expect(quarterRectangles(0b0100, 11, 23)).toEqual([{ x: 5, y: 11, width: 6, height: 12 }]);
});

it("keeps the rails of the wall going through a ledge and raises it to one side", () => {
  const [width, height] = [18, 38];
  for (const [ch, wall, side] of [
    ["╤", "═", "d"],
    ["╧", "═", "u"],
    ["╟", "║", "r"],
    ["╢", "║", "l"],
  ] as const) {
    const rectangles = boxRectangles(ch, width, height, 2)!;
    const filled = (from: { x: number; y: number }, to: { x: number; y: number }) =>
      rectangles.some(
        ({ x, y, width: w, height: h }) => x < to.x && x + w > from.x && y < to.y && y + h > from.y,
      );
    const edges = (shape: typeof rectangles) =>
      wall === "═"
        ? [shape.some(({ x }) => x === 0), shape.some(({ x, width: w }) => x + w === width)]
        : [shape.some(({ y }) => y === 0), shape.some(({ y, height: h }) => y + h === height)];
    expect(edges(rectangles)).toEqual(edges(boxRectangles(wall, width, height, 2)!));
    // Beyond the rails there is something only on the side of the ledge.
    const beyond = {
      u: filled({ x: 6, y: 0 }, { x: 12, y: 14 }),
      d: filled({ x: 6, y: 24 }, { x: 12, y: 38 }),
      l: filled({ x: 0, y: 14 }, { x: 5, y: 24 }),
      r: filled({ x: 13, y: 14 }, { x: 18, y: 24 }),
    };
    expect(beyond[side], ch).toBe(true);
    const back = ({ u: "d", d: "u", l: "r", r: "l" } as const)[side];
    expect(beyond[back], ch).toBe(false);
  }
});
