import { expect, it } from "vitest";
import { fanFrame } from "./fixture-light";

it("turns the blades of a fan six times a second, neighbours out of step", () => {
  const frames = ["×", "+"];
  const second = 1 / 24;
  const shown = [0, 1, 2, 3, 4, 5].map((step) =>
    fanFrame(frames, { x: 0, y: 0 }, (step * second) / 6),
  );
  expect(shown).toEqual(["×", "+", "×", "+", "×", "+"]);
  expect(fanFrame(frames, { x: 1, y: 0 }, 0)).toBe("+");
});
