import { expect, it } from "vitest";
import { pdaBlood, pdaCracks } from "./pda-wear";

const seeds = Array.from({ length: 300 }, (_, i) => `device ${i}`);

it("repeats the same marks for the same device and differs between devices", () => {
  expect(pdaBlood("device 1")).toEqual(pdaBlood("device 1"));
  expect(pdaCracks("device 1")).toEqual(pdaCracks("device 1"));
  expect(pdaBlood("device 1")).not.toEqual(pdaBlood("device 2"));
  expect(pdaCracks("device 1")).not.toEqual(pdaCracks("device 2"));
});

it("keeps blood off the display, within reach of the housing, thick in the middle of a stain", () => {
  let near = 0;
  for (const seed of seeds) {
    const dots = pdaBlood(seed);
    expect(dots.length).toBeGreaterThanOrEqual(12);
    expect(dots.every(({ x, y }) => x < 0 || x >= 80 || y < 0 || y >= 50)).toBe(true);
    expect(dots.every(({ x, y }) => Number.isInteger(x) && Number.isInteger(y))).toBe(true);
    expect(new Set(dots.map(({ x, y }) => `${x},${y}`)).size).toBe(dots.length);
    expect(dots.some(({ thick }) => thick === 2)).toBe(true);
    // The small housing reaches three cells to the sides and one row above and below.
    if (dots.some(({ x, y }) => x >= -3 && x < 83 && y >= -2 && y < 54)) {
      near += 1;
    }
  }
  expect(near / seeds.length).toBeGreaterThan(0.6);
});

it("starts every crack on the glass and makes webs, hairlines and chipped corners", () => {
  let webs = 0;
  let hairlines = 0;
  let corners = 0;
  for (const seed of seeds) {
    const { cracks, chips } = pdaCracks(seed);
    expect(cracks.length).toBeGreaterThan(2);
    expect(cracks[0]).toMatchObject({ wide: true });
    expect(cracks[0]!.x1).toBeGreaterThanOrEqual(0);
    expect(cracks[0]!.x1).toBeLessThanOrEqual(80);
    expect(cracks[0]!.y1).toBeGreaterThanOrEqual(0);
    expect(cracks[0]!.y1).toBeLessThanOrEqual(25);
    // A line may leave the glass by one step; the platform clips it there.
    for (const { x1, y1, x2, y2, opacity } of cracks) {
      for (const x of [x1, x2]) {
        expect(x).toBeGreaterThan(-5);
        expect(x).toBeLessThan(85);
      }
      for (const y of [y1, y2]) {
        expect(y).toBeGreaterThan(-3);
        expect(y).toBeLessThan(28);
      }
      expect(opacity).toBeGreaterThan(0);
      expect(opacity).toBeLessThanOrEqual(0.8);
    }
    if (!chips.length) {
      hairlines += 1;
    } else if (chips[0]!.length === 4) {
      corners += 1;
    } else {
      webs += 1;
    }
  }
  expect(webs).toBeGreaterThan(100);
  expect(hairlines).toBeGreaterThan(60);
  expect(corners).toBeGreaterThan(45);
});
