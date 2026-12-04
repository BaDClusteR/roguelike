import type { ColorId, Terminal } from "../terminal";
import { fill } from "./box";
import type { Rect } from "./box";
import { print } from "./text";

interface PopupStyle {
  readonly background: ColorId;
  readonly border: ColorId;
  readonly foreground: ColorId;
  readonly title?: string;
}

export function drawPopup(term: Terminal, area: Rect, style: PopupStyle): Rect {
  term.tint({ x: 0, y: 0, width: term.cols, height: term.rows }, [
    { color: "restDark", opacity: 0.35 },
  ]);
  const { x, y, width, height } = area;
  term.tint(
    {
      x: x + 1,
      y: y + 1,
      width: Math.min(width, term.cols - x - 1),
      height: Math.min(height, term.rows - y - 1),
    },
    [{ color: "restDark", opacity: 0.65 }],
  );
  fill(term, area, style.background);
  const left = x + 2;
  const top = y + 1;
  const right = x + width - 3;
  const bottom = y + height - 2;
  const line = "═".repeat(right - left - 1);
  print(term, left, top, `╔${line}╗`, style.border, style.background);
  print(term, left, bottom, `╚${line}╝`, style.border, style.background);
  for (let row = top + 1; row < bottom; row += 1) {
    term.put(left, row, "║", style.border, style.background);
    term.put(right, row, "║", style.border, style.background);
  }
  if (style.title) {
    const caption = ` ${[...style.title].slice(0, line.length - 2).join("")} `;
    const offset = Math.floor((width - [...caption].length) / 2);
    print(term, x + offset, top, caption, style.foreground, style.background);
  }
  return { x: x + 4, y: y + 2, width: width - 8, height: height - 4 };
}
