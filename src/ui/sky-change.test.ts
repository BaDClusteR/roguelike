import { expect, it } from "vitest";
import { createSkyChange } from "./sky-change";

const clear = { kind: "clear", strength: 0 } as const;
const rain = { kind: "rain", strength: 80 } as const;
const fog = { kind: "fog", strength: 100 } as const;

it("brings the rain on little by little in real time", () => {
  const sky = createSkyChange();
  expect(sky.look("town", 100, 0, clear, true)).toEqual({
    layers: [],
    changing: false,
    wetness: 0,
  });
  const strengths: number[] = [];
  let changing = true;
  for (let now = 100; changing; now += 100) {
    const step = sky.look("town", 200, now, rain, true);
    strengths.push(step.layers[0]?.strength ?? 0);
    ({ changing } = step);
  }
  expect(strengths[10]).toBeLessThan(0.1);
  expect(strengths.at(-1)).toBeCloseTo(0.8);
  expect(strengths.length).toBeGreaterThan(150);
  expect(strengths.every((value, index) => !index || value >= strengths[index - 1]!)).toBe(true);
});

it("thins one weather out while the next one gathers", () => {
  const sky = createSkyChange();
  sky.look("town", 100, 0, fog, true);
  const { layers } = sky.look("town", 200, 6_000, rain, true);
  expect(layers.map(({ kind }) => kind)).toEqual(["rain", "fog"]);
  expect(layers[0]!.strength).toBeCloseTo(0.25);
  expect(layers[1]!.strength).toBeCloseTo(0.75);
});

it("fills the puddles as slowly as the rain comes", () => {
  const sky = createSkyChange();
  sky.look("town", 100, 0, clear, true);
  expect(sky.look("town", 200, 2_400, rain, true, 1).wetness).toBeCloseTo(0.1);
  expect(sky.look("town", 200, 60_000, rain, true, 1).wetness).toBe(1);
});

it("simply has another weather in another place, after a long rest and without animation", () => {
  const sky = createSkyChange();
  const whole = { layers: [{ kind: "rain", strength: 0.8 }], changing: false, wetness: 0 };
  sky.look("town", 100, 0, clear, true);
  expect(sky.look("wastes", 100, 10, rain, true)).toEqual(whole);
  sky.look("wastes", 100, 20, clear, false);
  expect(sky.look("wastes", 5_000_000, 30, rain, true)).toEqual(whole);
  expect(sky.look("wastes", 5_000_000, 40, clear, false).layers).toEqual([]);
});
