import { grain } from "./grain";
import type { ColorId, Terminal } from "./terminal";
import type { Rect } from "./widgets/box";

const UPPER = 3;

/** A sheet of the Courier's notebook. Its upper edge is torn when it was taken out of the book. */
export function drawSheet(
  term: Terminal,
  { x, y, width, height }: Rect,
  seed: number,
  { torn = false, ruledFrom = 2, ruledTo = height }: PaperOptions = {},
): void {
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const shade = Math.round(grain(seed, col, row) * 10) / 20;
      term.put(x + col, y + row, " ", "bookInk", "bookPaper");
      term.tint({ x: x + col, y: y + row, width: 1, height: 1 }, [
        { color: "bookShade", opacity: shade, backgroundOnly: true },
        ...(torn && row === 0 && grain(seed + 6, col, 1) > 0.55
          ? [
              {
                color: "background" as const,
                opacity: 1,
                backgroundOnly: true as const,
                quarters: UPPER,
              },
            ]
          : []),
        ...(row >= ruledFrom && row < ruledTo
          ? [
              {
                color: "bookLine" as const,
                opacity: 0.3,
                backgroundOnly: true as const,
                band: [0.94, 1] as const,
              },
            ]
          : []),
      ]);
    }
  }
}

interface PaperOptions {
  readonly torn?: boolean;
  /** Rows with a printed line, from the top of the sheet. */
  readonly ruledFrom?: number;
  readonly ruledTo?: number;
}

/** Words written by hand on whatever is already there. Returns where they end. */
export function writeByHand(
  term: Terminal,
  x: number,
  y: number,
  value: string,
  ink: ColorId,
  width = Infinity,
): number {
  const shown = [...value].slice(0, width);
  // The paper is drawn first: its grain and lines stay under the letters.
  shown.forEach((ch, index) => term.letter(x + index, y, ch, ink));
  term.slant(x, y, shown.length);
  return x + shown.length;
}

/** A code and its place crossed out in one stroke. The rest of a long place gets its own. */
export function strikeLines(
  term: Terminal,
  x: number,
  placeX: number,
  y: number,
  lines: readonly string[],
  pen: ColorId,
  part = 1,
): void {
  lines.forEach((line, index) => {
    const from = index ? placeX : x;
    term.strike(from, y + index, Math.round((placeX + [...line].length - from) * part), pen);
  });
}

/** A pen line under words: low in the cell, as if drawn along the ruling. */
export function penLine(term: Terminal, x: number, y: number, width: number, color: ColorId): void {
  term.tint({ x, y, width, height: 1 }, [
    { color, opacity: 0.8, backgroundOnly: true, band: [0.9, 0.97] },
  ]);
}
