import type { ColorId, Terminal } from "../terminal";
import { drawPicture } from "./picture";
import { print } from "./text";

// Only the letters that some heading needs.
const letters: Readonly<Record<string, readonly string[]>> = {
  " ": ["....."],
  П: ["#####", "#...#", "#...#", "#...#", "#...#", "#...#"],
  А: [".###.", "#...#", "#...#", "#####", "#...#", "#...#"],
  У: ["#...#", "#...#", ".####", "....#", "....#", "####."],
  З: ["####.", "....#", ".###.", "....#", "....#", "####."],
  К: ["#...#", "#..#.", "###..", "#..#.", "#...#", "#...#"],
  Р: ["####.", "#...#", "#...#", "####.", "#....", "#...."],
  Ь: ["#....", "#....", "####.", "#...#", "#...#", "####."],
  Е: ["#####", "#....", "####.", "#....", "#....", "#####"],
  И: ["#...#", "#..##", "#.#.#", "##..#", "#...#", "#...#"],
  Н: ["#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  О: [".###.", "#...#", "#...#", "#...#", "#...#", ".###."],
  Т: ["#####", "..#..", "..#..", "..#..", "..#..", "..#.."],
  С: [".####", "#....", "#....", "#....", "#....", ".####"],
  Ч: ["#...#", "#...#", ".####", "....#", "....#", "....#"],
  Ы: ["#...#", "#...#", "##..#", "#.#.#", "#.#.#", "##..#"],
  Й: ["..#..", "#...#", "#..##", "#.#.#", "##..#", "#...#"],
  Г: ["#####", "#....", "#....", "#....", "#....", "#...."],
  Л: ["..###", ".#..#", ".#..#", ".#..#", ".#..#", "#...#"],
  // Its tail hangs below the line.
  Ц: ["#..#.", "#..#.", "#..#.", "#..#.", "#..#.", "#####", "....#"],
};

export const BLOCK_LETTER_ROWS = 3;

// A heading in letters three rows tall. A word with an unknown letter is printed as usual.
export function drawBlockLetters(
  term: Terminal,
  x: number,
  y: number,
  word: string,
  color: ColorId,
  step = 6,
): void {
  const shapes = [...word.toUpperCase()].map((letter) => letters[letter]);
  if (!term.supportsHalfBlocks || shapes.some((shape) => !shape)) {
    print(term, x, y + 1, word.toUpperCase(), color);
    return;
  }
  shapes.forEach((shape, i) => drawPicture(term, x + i * step, y, shape!, { "#": color }));
}
