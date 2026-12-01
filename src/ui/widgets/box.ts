import type { CellPosition, ColorId, Terminal } from "../terminal";
import { print } from "./text";

export interface Rect extends CellPosition {
  readonly width: number;
  readonly height: number;
}

export function contains(rect: Rect, cell: CellPosition): boolean {
  const { x, y, width, height } = rect;
  return cell.x >= x && cell.x < x + width && cell.y >= y && cell.y < y + height;
}

export function centered(term: Terminal, width: number, height: number): Rect {
  return {
    x: Math.floor((term.cols - width) / 2),
    y: Math.floor((term.rows - height) / 2),
    width,
    height,
  };
}

export function fill(term: Terminal, rect: Rect, bg: ColorId): void {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      term.put(x, y, " ", "text", bg);
    }
  }
}

export function frame(term: Terminal, rect: Rect, fg: ColorId, bg?: ColorId): void {
  const { x, y, width, height } = rect;
  if (width < 2 || height < 2) {
    return;
  }

  const horizontal = "─".repeat(width - 2);
  print(term, x, y, `┌${horizontal}┐`, fg, bg);
  print(term, x, y + height - 1, `└${horizontal}┘`, fg, bg);
  for (let row = y + 1; row < y + height - 1; row += 1) {
    term.put(x, row, "│", fg, bg);
    term.put(x + width - 1, row, "│", fg, bg);
  }
}

export function titledFrame(
  term: Terminal,
  rect: Rect,
  title: string,
  note = "",
  titleColor: ColorId = "text",
): void {
  frame(term, rect, "faint");
  const width = rect.width - 4;
  const noteWidth = note ? [...note].length + 2 : 0;
  print(
    term,
    rect.x + 2,
    rect.y,
    ` ${title.toUpperCase()} `,
    titleColor,
    undefined,
    width - noteWidth,
  );
  if (note && noteWidth < width) {
    print(term, rect.x + rect.width - noteWidth - 2, rect.y, ` ${note} `, "faint");
  }
}

export function highlightRow(term: Terminal, x: number, y: number, width: number): void {
  fill(term, { x, y, width, height: 1 }, "selection");
  term.put(x, y, "›", "hero", "selection");
}
