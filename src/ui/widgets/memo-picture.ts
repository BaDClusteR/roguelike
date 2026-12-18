import type { MemoPicture } from "../../content/memo/types";
import { connections, doubleWalls } from "../screens/terrain-glyph";
import { step } from "../../sim/core/geometry";
import { isColorId } from "../theme";
import type { ColorId, Terminal } from "../terminal";

const common: Readonly<Partial<Record<string, readonly [string, ColorId]>>> = {
  "@": ["@", "hero"],
  ".": [".", "floor"],
  "+": ["+", "door"],
  _: ["_", "text"],
};

/** A piece of the map drawn the way the game draws it. Returns its height. */
export function drawMemoPicture(
  term: Terminal,
  x: number,
  y: number,
  { rows, signs }: MemoPicture,
): number {
  const cells = rows.map((row) => [...row]);
  const isWall = (cell: { x: number; y: number }) => cells[cell.y]?.[cell.x] === "#";
  cells.forEach((line, row) =>
    line.forEach((ch, column) => {
      const own = signs?.[ch];
      if (own) {
        term.put(x + column, y + row, own.ch, isColorId(own.fg) ? own.fg : "text");
      } else if (ch === "#") {
        const sides = connections.reduce(
          (mask, direction, index) =>
            isWall(step({ x: column, y: row }, direction)) ? mask | (1 << index) : mask,
          0,
        );
        term.put(x + column, y + row, doubleWalls[sides]!, "wall");
      } else {
        const [shape, color] = common[ch] ?? [ch, "dim" as const];
        term.put(x + column, y + row, shape, color);
      }
    }),
  );
  return rows.length;
}
