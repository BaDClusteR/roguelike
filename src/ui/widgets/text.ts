import type { ColorId, Terminal } from "../terminal";

export function print(
  term: Terminal,
  x: number,
  y: number,
  text: string,
  fg: ColorId,
  bg?: ColorId,
  width = term.cols - x,
  opacity?: number,
): void {
  [...text]
    .slice(0, Math.max(0, width))
    .forEach((ch, i) => term.put(x + i, y, ch, fg, bg, opacity));
}

export function wrapText(text: string, width: number): string[] {
  if (width < 1) {
    return [];
  }

  return text.split(/\r?\n/).flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.match(/\S+/g) ?? []) {
      const characters = [...word];
      if (line && [...line].length + 1 + characters.length > width) {
        lines.push(line);
        line = "";
      }
      while (characters.length > width) {
        lines.push(characters.splice(0, width).join(""));
      }
      line += (line ? " " : "") + characters.join("");
    }
    return [...lines, line];
  });
}

export function printRight(
  term: Terminal,
  right: number,
  y: number,
  value: string,
  fg: ColorId,
  bg?: ColorId,
): void {
  print(term, right - [...value].length + 1, y, value, fg, bg);
}

export function field(
  term: Terminal,
  x: number,
  y: number,
  valueX: number,
  label: string,
  value: string,
  bg?: ColorId,
): void {
  print(term, x, y, label, "dim", bg, valueX - x - 1);
  print(term, valueX, y, value, "text", bg);
}

export function shortcut(
  term: Terminal,
  x: number,
  y: number,
  keys: string,
  label: string,
  bg?: ColorId,
): number {
  print(term, x, y, keys, "text", bg);
  const caption = ` — ${label}`;
  print(term, x + [...keys].length, y, caption, "dim", bg);
  return x + [...keys].length + [...caption].length;
}
