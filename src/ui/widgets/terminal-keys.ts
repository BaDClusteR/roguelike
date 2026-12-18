import type { Terminal } from "../terminal";
import type { Rect } from "./box";
import { print } from "./text";

export function drawTerminalKeys(
  term: Terminal,
  y: number,
  entries: readonly (readonly [key: string, label: string])[],
  area: Pick<Rect, "x" | "width"> = { x: 0, width: term.cols },
): Rect[] {
  let x = area.x + 2;
  return entries.map(([key, label]) => {
    const width = Math.min(Math.max(0, area.x + area.width - x - 2), key.length + label.length + 2);
    print(term, x, y, key, "techBg", "tech", width);
    print(
      term,
      x + key.length,
      y,
      ` ${label} `,
      "tech",
      "selection",
      Math.max(0, width - key.length),
    );
    const bounds = { x, y, width, height: 1 };
    x += width + 1;
    return bounds;
  });
}
