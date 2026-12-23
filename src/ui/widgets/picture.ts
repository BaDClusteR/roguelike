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

/** A picture whose every dot has become a square of `scale` dots. */
export function enlargePicture(rows: readonly string[], scale: number): string[] {
  return rows.flatMap((row) =>
    Array.from({ length: scale }, () => [...row].map((dot) => dot.repeat(scale)).join("")),
  );
}

/**
 * A picture at half its size: every square of four dots becomes one, of the color most of them
 * have. A square with fewer than two dots stays empty, so thin lines do not smear.
 */
export function shrinkPicture(rows: readonly string[]): string[] {
  const width = Math.max(0, ...rows.map((row) => row.length));
  const shrunk: string[] = [];
  for (let y = 0; y < rows.length; y += 2) {
    let line = "";
    for (let x = 0; x < width; x += 2) {
      const dots = [rows[y]?.[x], rows[y]?.[x + 1], rows[y + 1]?.[x], rows[y + 1]?.[x + 1]].filter(
        (dot): dot is string => dot !== undefined && dot !== ".",
      );
      const counts = new Map<string, number>();
      for (const dot of dots) {
        counts.set(dot, (counts.get(dot) ?? 0) + 1);
      }
      let best = ".";
      let most = 0;
      for (const [dot, count] of counts) {
        if (count > most) {
          best = dot;
          most = count;
        }
      }
      line += dots.length >= 2 ? best : ".";
    }
    shrunk.push(line);
  }
  while (shrunk.length && !shrunk.at(-1)!.replaceAll(".", "")) {
    shrunk.pop();
  }
  return shrunk;
}
