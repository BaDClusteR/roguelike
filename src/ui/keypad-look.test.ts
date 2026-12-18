import { expect, it } from "vitest";
import { keypadPast, wornVisibility } from "./keypad-look";

const seeds = Array.from({ length: 200 }, (_, index) => `lock.${index}`);

it("ages a lock by its seed within the limits of its kind", () => {
  for (const seed of seeds) {
    expect(keypadPast("steel", seed)).toEqual(keypadPast("steel", seed));
    const lab = keypadPast("lab", seed);
    expect(lab.age).toBeLessThan(0.23);
    expect([lab.torn.size, lab.tape, lab.wire, lab.weak]).toEqual([0, false, undefined, undefined]);
    expect(keypadPast("patched", seed).age).toBeGreaterThanOrEqual(0.7);
  }
  const old = seeds.map((seed) => keypadPast("patched", seed));
  expect(old.some(({ torn }) => torn.size === 2)).toBe(true);
  expect(old.some(({ wire }) => wire !== undefined)).toBe(true);
  expect(seeds.some((seed) => keypadPast("steel", seed).torn.size > 0)).toBe(true);
  expect(seeds.some((seed) => keypadPast("steel", seed).torn.size === 0)).toBe(true);
});

it("shows worn keys gradually, starting from a keen eye", () => {
  expect([1, 5, 6].map(wornVisibility)).toEqual([0, 0, 0]);
  expect(wornVisibility(7)).toBeGreaterThan(0);
  expect(wornVisibility(9)).toBeGreaterThan(wornVisibility(7));
  expect([12, 20].map(wornVisibility)).toEqual([1, 1]);
});
