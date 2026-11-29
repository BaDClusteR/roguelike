import { expect, it, vi } from "vitest";
import { createRngState, deriveSeed, Rng } from "./rng";

function sequence(rng: Rng, count: number): number[] {
  return Array.from({ length: count }, () => rng.uint32());
}

it("matches the reference generator for four known state words", () => {
  expect(sequence(new Rng([1, 2, 3, 4]), 8)).toEqual([
    11520, 0, 5927040, 70819200, 2031721883, 1637235492, 1287239034, 3734860849,
  ]);
});

it("keeps the seeded Unicode sequence stable and resumes from cloned words", () => {
  const state = createRngState("Курьер");
  const rng = new Rng(state);
  expect(sequence(rng, 8)).toEqual([
    4097160993, 4164278728, 1048009818, 3843873769, 2024712665, 1316978053, 255316485, 744008764,
  ]);
  const resumed = new Rng(structuredClone(state));
  expect(sequence(resumed, 32)).toEqual(sequence(rng, 32));
});

it("derives streams from distinct seed parts without consuming the gameplay RNG", () => {
  const map = deriveSeed("world", "location", "one");
  const otherMap = deriveSeed("world", "location", "two");
  expect(map).not.toBe(otherMap);
  expect(deriveSeed("world", "a:b", "c")).not.toBe(deriveSeed("world", "a", "b:c"));
  expect(deriveSeed("world", "a")).not.toBe(deriveSeed("world", "a", ""));
  const gameplay = new Rng(createRngState("world"));
  const expected = sequence(new Rng(createRngState(map)), 8);
  sequence(gameplay, 500);
  expect(sequence(new Rng(createRngState(deriveSeed("world", "location", "one"))), 8)).toEqual(
    expected,
  );
  expect(sequence(new Rng(createRngState(otherMap)), 8)).not.toEqual(expected);
});

it("draws inclusive ranges, discarding the biased 32-bit tail", () => {
  const rng = new Rng(createRngState("range"));
  const draw = vi
    .spyOn(rng, "uint32")
    .mockReturnValueOnce(0xffffffff)
    .mockReturnValueOnce(0)
    .mockReturnValueOnce(2);
  expect(rng.int(-2, 0)).toBe(-2);
  expect(draw).toHaveBeenCalledTimes(2);
  expect(rng.int(-2, 0)).toBe(0);
  draw.mockReturnValueOnce(0xffffffff);
  expect(rng.int(0, 0xffffffff)).toBe(0xffffffff);
  expect(rng.int(-4, -4)).toBe(-4);
});

it("provides chance, choice, weighted choice, shuffling and dice", () => {
  const rng = new Rng(createRngState("choices"));
  const draw = vi.spyOn(rng, "uint32");
  expect(rng.chance(0)).toBe(false);
  expect(rng.chance(100)).toBe(true);
  expect(draw).not.toHaveBeenCalled();
  draw.mockReturnValueOnce(49).mockReturnValueOnce(50);
  expect(rng.chance(50)).toBe(true);
  expect(rng.chance(50)).toBe(false);
  expect(rng.pick(["only"])).toBe("only");

  const weighted = [
    { value: "never", weight: 0 },
    { value: "first", weight: 2 },
    { value: "second", weight: 3 },
  ];
  draw.mockReturnValueOnce(1).mockReturnValueOnce(2);
  expect(rng.weightedPick(weighted)).toBe("first");
  expect(rng.weightedPick(weighted)).toBe("second");

  const items = ["first", "second", "third"] as const;
  draw.mockReturnValueOnce(0).mockReturnValueOnce(0);
  expect(rng.shuffle(items)).toEqual(["second", "third", "first"]);
  expect(items).toEqual(["first", "second", "third"]);
  expect(rng.shuffle([])).toEqual([]);
  draw.mockReturnValueOnce(0).mockReturnValueOnce(5).mockReturnValueOnce(2);
  expect(rng.roll(3, 6)).toBe(10);
  expect(rng.roll(0, 6)).toBe(0);
});

it("rejects invalid draw inputs without consuming the stream", () => {
  const state = createRngState("invalid");
  const before = [...state];
  const rng = new Rng(state);
  expect(() => rng.int(2, 1)).toThrow(RangeError);
  expect(() => rng.int(1.5, 2)).toThrow(RangeError);
  expect(() => rng.int(0, 0x100000000)).toThrow(RangeError);
  expect(() => rng.chance(101)).toThrow(RangeError);
  expect(() => rng.pick([])).toThrow(RangeError);
  expect(() => rng.weightedPick([{ value: "x", weight: -1 }])).toThrow(RangeError);
  expect(() => rng.weightedPick([{ value: "x", weight: 0 }])).toThrow(RangeError);
  expect(() => rng.roll(1, 0)).toThrow(RangeError);
  expect(() => rng.roll(-1, 6)).toThrow(RangeError);
  expect(state).toEqual(before);
});
