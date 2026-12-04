import type { Terminal } from "../terminal";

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
  E: "adefg",
  r: "eg",
  O: "abcdef",
  P: "abefg",
  n: "ceg",
  b: "cdefg",
  L: "def",
  C: "adef",
};

export const digitWidth = (scale: number) => 2 * scale + 3;
export const digitHeight = (scale: number) => 2 * scale + 3;

export function drawDigit(term: Terminal, x: number, y: number, value: string, scale = 1): void {
  const on = segments[value] ?? "";
  const edge = digitWidth(scale) - 2;
  const middle = scale + 1;
  function put(dx: number, dy: number, ch: string, segment: string) {
    term.put(
      x + dx,
      y + dy,
      ch,
      on.includes(segment) ? "keypadSegment" : "keypadGreenOff",
      "techBg",
    );
  }
  for (let offset = 1; offset < edge; offset += 1) {
    put(offset, 0, "━", "a");
    put(offset, middle, "━", "g");
    put(offset, 2 * middle, "━", "d");
  }
  for (let offset = 1; offset <= scale; offset += 1) {
    put(0, offset, "┃", "f");
    put(edge, offset, "┃", "b");
    put(0, middle + offset, "┃", "e");
    put(edge, middle + offset, "┃", "c");
  }
}
