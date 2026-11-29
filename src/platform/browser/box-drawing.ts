const branches: Readonly<Partial<Record<string, string>>> = {
  "─": "lr",
  "│": "ud",
  "┌": "rd",
  "┐": "ld",
  "└": "ru",
  "┘": "lu",
  "├": "rud",
  "┤": "lud",
  "┬": "lrd",
  "┴": "lru",
  "┼": "lrud",
  "━": "lr",
  "┃": "ud",
};

interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function boxRectangles(
  ch: string,
  width: number,
  height: number,
  pixelRatio: number,
): readonly PixelRect[] | undefined {
  if (ch === "█") {
    return [{ x: 0, y: 0, width, height }];
  }
  const line = Object.hasOwn(branches, ch) ? branches[ch] : undefined;
  if (!line) {
    return;
  }

  const bold = ch === "━" || ch === "┃";
  const thickness = Math.min(
    width,
    height,
    Math.max(1, Math.round(bold ? height / 4 : pixelRatio)),
  );
  const centerX = Math.floor((width - thickness) / 2);
  const centerY = Math.floor((height - thickness) / 2);
  const rectangles: PixelRect[] = [];
  const left = line.includes("l");
  const right = line.includes("r");
  if (left || right) {
    const x = left ? 0 : centerX;
    const end = right ? width : centerX + thickness;
    rectangles.push({ x, y: centerY, width: end - x, height: thickness });
  }
  const up = line.includes("u");
  const down = line.includes("d");
  if (up || down) {
    const y = up ? 0 : centerY;
    const end = down ? height : centerY + thickness;
    rectangles.push({ x: centerX, y, width: thickness, height: end - y });
  }
  return rectangles;
}
