import { expect, it } from "vitest";
import { psiMaximum, recoverPsi } from "./psi";

it("scales capacity and recovery with Intelligence", () => {
  expect(psiMaximum(4)).toBe(16);
  expect(psiMaximum(8)).toBe(32);
  const low = { points: 0, recovery: 0 };
  const high = { points: 0, recovery: 0 };
  recoverPsi(low, 4, 500);
  recoverPsi(high, 8, 500);
  expect([low.points, high.points]).toEqual([2, 4]);
});

it("recovers the same amount across split intervals and stops at capacity", () => {
  const split = { points: 15, recovery: 0 };
  const full = { ...split };
  for (const ticks of [40, 30, 200]) {
    recoverPsi(split, 5, ticks);
  }
  recoverPsi(full, 5, 270);
  expect(split).toEqual(full);
  recoverPsi(full, 5, 100_000);
  expect(full).toEqual({ points: 20, recovery: 0 });
});

it("carries fractional recovery across ticks even at the lowest Intelligence", () => {
  const split = { points: 0, recovery: 0 };
  const full = { ...split };
  for (let tick = 0; tick < 1001; tick += 1) {
    recoverPsi(split, 1, 1, 75);
  }
  recoverPsi(full, 1, 1001, 75);
  expect(split).toEqual(full);
  expect(full).toEqual({ points: 0, recovery: 750, recoveryFraction: 75 });
  recoverPsi(full, 1, 333, 75);
  expect(full).toEqual({ points: 1, recovery: 0, recoveryFraction: 50 });
});
