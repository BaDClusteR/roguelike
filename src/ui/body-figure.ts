import type { ColorId, Terminal } from "./terminal";

/** Two rows of dots in every row of the terminal: h — head, t — torso, a — arm, l — leg. */
const DOTS = [
  ".....hhh.....",
  "....hhhhh....",
  "....hhhhh....",
  ".....hhh.....",
  "...ttttttt...",
  "..aatttttaa..",
  ".aa.ttttt.aa.",
  ".aa.ttttt.aa.",
  ".aa.ttttt.aa.",
  ".aa.ttttt.aa.",
  ".a..ttttt..a.",
  "....ll.ll....",
  "....ll.ll....",
  "....ll.ll....",
  "....ll.ll....",
  "....ll.ll....",
  "....ll.ll....",
  "...lll.lll...",
] as const;

const ZONES: Readonly<Record<string, string>> = { h: "head", t: "torso", a: "arm", l: "leg" };

export const BODY_FIGURE = { width: 13, height: DOTS.length / 2 } as const;

/** A small person made of dots; every part of the body has a color of its own. */
export function drawBodyFigure(
  term: Terminal,
  x: number,
  y: number,
  tone: (zone: string) => ColorId,
): void {
  DOTS.forEach((dots, row) => {
    [...dots].forEach((dot, col) => {
      const zone = ZONES[dot];
      if (zone) {
        term.tint({ x: x + col, y: y + Math.floor(row / 2), width: 1, height: 1 }, [
          { color: tone(zone), opacity: 1, backgroundOnly: true, quarters: row % 2 ? 12 : 3 },
        ]);
      }
    });
  });
}
