import type { ColorId, Terminal } from "../terminal";
import { isColorId } from "../theme";

/** The size of a picture in terminal cells. */
export function pictureSize(rows: readonly string[]): { width: number; height: number } {
  return {
    width: Math.max(0, ...rows.map((row) => row.length)),
    height: Math.ceil(rows.length / 2),
  };
}

/** Draws a picture of dots: every cell shows an upper and a lower dot of its own color. */
export function drawPicture(
  term: Terminal,
  x: number,
  y: number,
  rows: readonly string[],
  tones: Readonly<Record<string, string>>,
  bg: ColorId = "background",
): void {
  const { width, height } = pictureSize(rows);
  const tone = (row: number, column: number): ColorId | undefined => {
    const letter = rows[row]?.[column];
    const role = letter === undefined || !Object.hasOwn(tones, letter) ? undefined : tones[letter];
    return isColorId(role) ? role : undefined;
  };
  for (let line = 0; line < height; line += 1) {
    for (let column = 0; column < width; column += 1) {
      const upper = tone(line * 2, column);
      const lower = tone(line * 2 + 1, column);
      if (upper || lower) {
        term.put(x + column, y + line, "▀", upper ?? bg, lower ?? bg);
      }
    }
  }
}
