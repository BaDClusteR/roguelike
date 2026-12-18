import { expect, it } from "vitest";
import { createRngState, Rng } from "../core/rng";
import { pdaWearOdds, wearPda } from "./pda";

const rolls = (odds: Parameters<typeof wearPda>[1], wear?: Parameters<typeof wearPda>[2]) =>
  Array.from({ length: 2000 }, (_, i) =>
    wearPda(new Rng(createRngState(`pda rules ${i}`)), odds, wear),
  );
const share = (values: readonly unknown[], test: (value: never) => boolean) =>
  values.filter(test as (value: unknown) => boolean).length / values.length;

it("cracks about half of the dropped devices and far fewer of the stored ones", () => {
  const dropped = rolls(pdaWearOdds.dropped);
  const stored = rolls(pdaWearOdds.stored);
  const cracked = (wear?: { crack?: true }) => wear?.crack === true;
  expect(share(dropped, cracked)).toBeGreaterThan(0.44);
  expect(share(dropped, cracked)).toBeLessThan(0.56);
  expect(share(stored, cracked)).toBeLessThan(0.12);
  expect(dropped.every((wear) => !wear?.blood)).toBe(true);
});

it("loses keys less readily with every key already gone", () => {
  const lost = (wear?: { lostKeys?: number }) =>
    [0, 1, 2, 3].filter((key) => (wear?.lostKeys ?? 0) & (1 << key)).length;
  const dropped = rolls(pdaWearOdds.dropped).map(lost);
  const counts = [0, 1, 2, 3, 4].map((count) => dropped.filter((n) => n === count).length);
  expect(counts[1]).toBeGreaterThan(counts[2]! * 2);
  expect(counts[2]).toBeGreaterThan(counts[3]! * 3);
  expect(counts[4]).toBeLessThan(5);
  expect(share(rolls(pdaWearOdds.stored).map(lost), (n: number) => n > 0)).toBeLessThan(0.25);
  const again = rolls(pdaWearOdds.dropped, { lostKeys: 0b0111 }).map(lost);
  expect(share(again, (n: number) => n === 4)).toBeLessThan(0.06);
});

it("only adds damage and reports nothing for an untouched device", () => {
  const before = { blood: true, lostKeys: 0b0010 } as const;
  for (const wear of rolls(pdaWearOdds.wounded, before)) {
    expect(wear?.blood).toBe(true);
    expect(wear?.lostKeys).toBe(0b0010);
  }
  expect(wearPda(new Rng(createRngState("clean")), { blood: 0, crack: 0, key: 0 })).toBeUndefined();
  const wounded = rolls(pdaWearOdds.wounded);
  expect(share(wounded, (wear?: { blood?: true }) => wear?.blood === true)).toBeGreaterThan(
    share(wounded, (wear?: { crack?: true }) => wear?.crack === true),
  );
});
