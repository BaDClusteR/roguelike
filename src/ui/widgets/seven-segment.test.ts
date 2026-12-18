import { expect, it } from "vitest";
import { MemoryTerminal } from "../memory-terminal";
import { DIGIT_HEIGHT, DIGIT_WIDTH, drawDigit } from "./seven-segment";

const colors = { on: "tech", off: "padLabOff", glass: "techBg" } as const;

function lamps(value: string) {
  const term = new MemoryTerminal(DIGIT_WIDTH, DIGIT_HEIGHT);
  drawDigit(term, 0, 0, value, colors);
  term.flush();
  return Array.from({ length: 2 * DIGIT_HEIGHT - 1 }, (_, half) =>
    Array.from({ length: DIGIT_WIDTH }, (_, x) => {
      const cell = term.cellAt(x, Math.floor(half / 2));
      const color = cell?.ch === "▀" && half % 2 === 0 ? cell.fg : cell?.bg;
      return color === "tech" ? "#" : ".";
    }).join(""),
  );
}

it("lights only the lamps of the digit", () => {
  expect(lamps("4")).toEqual([
    "......",
    ...Array<string>(5).fill("#....#"),
    ".####.",
    ...Array<string>(5).fill(".....#"),
    "......",
  ]);
  expect(lamps(" ").join("")).not.toContain("#");
  expect(lamps("-").filter((row) => row.includes("#"))).toEqual([".####."]);
});

it("gives every digit a picture of its own", () => {
  expect(new Set([..."0123456789"].map((digit) => lamps(digit).join("/"))).size).toBe(10);
});
