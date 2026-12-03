import { expect, it } from "vitest";
import { hackAttempts, scoreGuess } from "./rules";

it.each([
  ["1122", "2211", 0, 4],
  ["1123", "1111", 2, 0],
  ["0133", "3300", 0, 3],
  ["0123", "0000", 1, 0],
  ["0123", "0123", 4, 0],
  ["0123", "5555", 0, 0],
])("scores %s against %s without double counting", (secret, guess, exact, misplaced) => {
  expect(scoreGuess(secret, guess)).toEqual({ guess, exact, misplaced });
});

it("adds one attempt per intelligence step", () => {
  const profile = {
    alphabet: "012345",
    length: 4,
    baseAttempts: 5,
    intelligenceStep: 2,
    attemptTicks: 200,
    lockoutTicks: 3000,
  };
  expect([0, 1, 2, 4, 5, 6, 9].map((intelligence) => hackAttempts(profile, intelligence))).toEqual([
    5, 5, 6, 7, 7, 8, 9,
  ]);
});
