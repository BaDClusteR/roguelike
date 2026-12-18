import { expect, it } from "vitest";
import { cellPoint } from "../sim/core/grid";
import { MemoryTerminal } from "./memory-terminal";
import {
  drawWeatherSign,
  fallingDrops,
  fireSigns,
  isPuddle,
  lightningFlash,
  mistDensity,
} from "./weather";
import type { WeatherSign } from "./weather";

const map = { width: 40, height: 30 };
const cells = Array.from({ length: map.width * map.height }, (_, i) => cellPoint(i, map.width));

it("covers a fifth of the soaked ground with puddles and none of the dry ground", () => {
  const share = (wetness: number) =>
    Array.from(
      { length: 20 },
      (_, place) => cells.filter((point) => isPuddle(point, wetness, place * 7919)).length,
    ).reduce((sum, count) => sum + count, 0) /
    (20 * cells.length);
  expect(share(1)).toBeGreaterThan(0.14);
  expect(share(1)).toBeLessThan(0.26);
  expect(share(0.5)).toBeLessThan(share(1));
  expect(share(0)).toBe(0);
});

it("repeats a frame for the same clock and lands every drop on the open ground", () => {
  const open = ({ x }: { x: number }) => x >= 10;
  for (const kind of ["rain", "storm"] as const) {
    const sky = { kind, strength: 1, clock: 12_345 };
    const drops = fallingDrops(map, sky, open, () => false);
    expect(drops).toEqual(fallingDrops(map, sky, open, () => false));
    expect(drops.size).toBeGreaterThan(50);
    expect([...drops.keys()].every((index) => cellPoint(index, map.width).x >= 10)).toBe(true);
    expect([...drops.values()].every(({ ch }) => ch !== "/")).toBe(true);
  }
  const dry = { kind: "fog", strength: 1, clock: 0 } as const;
  expect(
    fallingDrops(
      map,
      dry,
      () => true,
      () => true,
    ).size,
  ).toBe(0);
});

it("does not let sparks through the wall above a fire", () => {
  for (let clock = 0; clock < 20_000; clock += 90) {
    const signs = new Map<number, WeatherSign>();
    const fire = { x: 20, y: 15 };
    const open = ({ y }: { y: number }) => y !== 13;
    fireSigns(signs, map, fire, clock, { soaked: false, windy: true }, open);
    expect([...signs.keys()].every((index) => cellPoint(index, map.width).y === 14)).toBe(true);
  }
});

it("thins the mist around the hero and flashes at most twice in eight seconds", () => {
  const hero = { x: 20, y: 15 };
  const sky = { kind: "fog", strength: 1, clock: 5000 } as const;
  const far = cells.filter(({ x, y }) => Math.hypot(x - hero.x, y - hero.y) > 8);
  const mean = (points: typeof cells) =>
    points.reduce((sum, point) => sum + mistDensity(point, map, hero, sky), 0) / points.length;
  expect(mean([hero])).toBeLessThan(0.31);
  expect(mean(far)).toBeGreaterThan(mean([hero]));
  let bursts = 0;
  let before = 0;
  for (let clock = 0; clock < 80_000; clock += 10) {
    const flash = lightningFlash({ kind: "storm", strength: 1, clock });
    bursts += Number(flash > 0.8 && before <= 0.8);
    before = flash;
  }
  expect(bursts).toBeLessThanOrEqual(20);
  expect(bursts).toBeGreaterThan(10);
});

it("mixes the color of a drop toward the light without making it brighter", () => {
  const term = new MemoryTerminal(3, 1);
  const drop = { ch: "|", tone: "rain", opacity: 0.9 } as const;
  drawWeatherSign(term, { x: 0, y: 0 }, drop, 1);
  drawWeatherSign(term, { x: 1, y: 0 }, drop, 1, { tone: "warmLight", share: 0.5 });
  term.flush();
  expect(term.cellAt(0, 0)).toEqual({ ch: "|", fg: "rain", bg: "background", opacity: 0.9 });
  const { opacity = 1, overlay } = term.cellAt(1, 0)!;
  expect(overlay).toMatchObject({ ch: "|", fg: "warmLight" });
  // Together both glyphs hide as much of the background as the single one.
  expect((1 - opacity) * (1 - overlay!.opacity)).toBeCloseTo(0.1);
});
