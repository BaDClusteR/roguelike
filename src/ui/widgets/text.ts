import type { ColorId, Terminal } from "../terminal";

/** A piece of a line with a color of its own. */
export interface ColoredPart {
  readonly text: string;
  readonly tone?: ColorId;
}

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

/** Words over a picture: what is painted under them stays. */
export function engrave(
  term: Terminal,
  x: number,
  y: number,
  text: string,
  fg: ColorId,
  width = term.cols - x,
): void {
  [...text].slice(0, Math.max(0, width)).forEach((ch, i) => term.letter(x + i, y, ch, fg));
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

export function drawTextParts(
  term: Terminal,
  x: number,
  y: number,
  width: number,
  segments: readonly ColoredPart[],
  color: ColorId,
  bg?: ColorId,
): number {
  const end = x + width;
  for (const part of segments) {
    print(term, x, y, part.text, part.tone ?? color, bg, end - x);
    x += [...part.text].length;
    if (x >= end) {
      break;
    }
  }
  return Math.min(x, end);
}

export function wrapTextParts<Part extends ColoredPart>(
  parts: readonly Part[],
  width: number,
): Part[][] {
  const value = parts.map(({ text }) => text).join("");
  let partEnd = 0;
  const spans = parts.map((part) => {
    const start = partEnd;
    partEnd += part.text.length;
    return { part, start, end: partEnd };
  });
  let next = 0;
  return wrapText(value, width).map((line) => {
    const start = value.indexOf(line, next);
    next = start + line.length;
    return spans.flatMap(({ part, start: from, end }) => {
      const left = Math.max(from, start);
      const right = Math.min(end, next);
      return left < right ? [{ ...part, text: part.text.slice(left - from, right - from) }] : [];
    });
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
  tone: ColorId = "text",
  bg?: ColorId,
): void {
  print(term, x, y, label, "dim", bg, valueX - x - 1);
  print(term, valueX, y, value, tone, bg);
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
