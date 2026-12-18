import { expect, it } from "vitest";
import { badgeWear, BADGE_SIZE } from "./badge-wear";

it("repeats stains and burns per code and preserves critical ink under both", () => {
  let bloody = 0;
  for (let seed = 0; seed < 120; seed++) {
    const code = seed.toString(2).padStart(68, "0");
    const ordinary = badgeWear(code, true, true, false);
    expect(badgeWear(code, true, true, false)).toEqual(ordinary);
    expect(badgeWear(code, false, false, false)).toEqual({ stains: [], burns: [] });
    if (ordinary.stains.length) {
      bloody++;
    }
    const { width, height } = BADGE_SIZE;
    expect(
      [...ordinary.burns, ...ordinary.stains].every(
        (p) => p.x >= 0 && p.y >= 0 && p.x < width && p.y < height,
      ),
    ).toBe(true);
    expect(ordinary.burns.filter((p) => p.depth > 0).length).toBeLessThanOrEqual(
      width * height * 0.75,
    );
    const key = badgeWear(code, true, true, true);
    const ink = ({ x, y }: { x: number; y: number }) =>
      y === 7 || (x >= 11 && (y === 2 || y === 3));
    expect(key.burns.some(ink)).toBe(false);
    expect(key.stains.filter(ink).every((dot) => dot.opacity <= 0.25)).toBe(true);
    expect(key.stains.map(({ x, y }) => [x, y])).toEqual(ordinary.stains.map(({ x, y }) => [x, y]));
  }
  expect(bloody).toBeGreaterThan(30);
  expect(bloody).toBeLessThan(90);
});
