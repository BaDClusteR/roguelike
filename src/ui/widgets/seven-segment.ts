import type { ColorId, Terminal } from "../terminal";

// a b c d e f g
const segments: Readonly<Record<string, string>> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abdeg",
  "3": "abcdg",
  "4": "bcfg",
  "5": "acdfg",
  "6": "acdefg",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
  "-": "g",
  _: "d",
};

export const DIGIT_WIDTH = 6;
export const DIGIT_HEIGHT = 7;

// Rows of the digit in half cells.
const MIDDLE = 6;
const BOTTOM = 12;

function segmentAt(x: number, y: number): string | undefined {
  const inside = x > 0 && x < DIGIT_WIDTH - 1;
  if (y === 0 || y === MIDDLE || y === BOTTOM) {
    return inside ? (y === 0 ? "a" : y === MIDDLE ? "g" : "d") : undefined;
  }
  if (inside || y > BOTTOM) {
    return;
  }
  return x === 0 ? (y < MIDDLE ? "f" : "e") : y < MIDDLE ? "b" : "c";
}

export interface DigitColors {
  readonly on: ColorId;
  readonly off: ColorId;
  readonly glass: ColorId;
  /** The lower left segment hardly glows. */
  readonly weak?: boolean;
}

/** A digit of lamps on dark glass. Each cell holds two lamps, one over the other. */
export function drawDigit(
  term: Terminal,
  x: number,
  y: number,
  value: string,
  { on, off, glass, weak }: DigitColors,
): void {
  const lit = segments[value] ?? "";
  for (let row = 0; row < DIGIT_HEIGHT; row += 1) {
    for (let col = 0; col < DIGIT_WIDTH; col += 1) {
      const [upper, lower] = [2 * row, 2 * row + 1].map((half) => {
        const segment = segmentAt(col, half);
        return segment ? (lit.includes(segment) ? on : off) : glass;
      }) as [ColorId, ColorId];
      const same = upper === lower;
      term.put(x + col, y + row, same ? " " : "▀", upper, lower);
      if (weak && col === 0 && 2 * row > MIDDLE && lit.includes("e")) {
        term.tint({ x, y: y + row, width: 1, height: 1 }, [{ color: off, opacity: 0.65 }]);
      }
    }
  }
}
