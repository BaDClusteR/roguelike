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

const doubleBranches: Readonly<Partial<Record<string, string>>> = {
  "═": "lr",
  "║": "ud",
  "╔": "rd",
  "╗": "ld",
  "╚": "ru",
  "╝": "lu",
  "╠": "rud",
  "╣": "lud",
  "╦": "lrd",
  "╩": "lru",
  "╬": "lrud",
};

interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function doubleRectangles(
  line: string,
  width: number,
  height: number,
  thickness: number,
): PixelRect[] {
  const left = line.includes("l");
  const right = line.includes("r");
  const up = line.includes("u");
  const down = line.includes("d");
  const x1 = Math.floor((width - 3 * thickness) / 2);
  const x2 = x1 + 2 * thickness;
  const y1 = Math.floor((height - 3 * thickness) / 2);
  const y2 = y1 + 2 * thickness;
  const rectangles: PixelRect[] = [];

  for (const [y, vertical] of [
    [y1, up],
    [y2, down],
  ] as const) {
    if (left) {
      rectangles.push({ x: 0, y, width: x1 + thickness, height: thickness });
    }
    if (right) {
      rectangles.push({ x: x2, y, width: width - x2, height: thickness });
    }
    if (!vertical && (left || right)) {
      rectangles.push({ x: x1 + thickness, y, width: thickness, height: thickness });
    }
  }
  for (const [x, horizontal] of [
    [x1, left],
    [x2, right],
  ] as const) {
    const bridge = !horizontal && (up || down);
    if (up) {
      rectangles.push({ x, y: 0, width: thickness, height: y1 });
    }
    if (down) {
      rectangles.push({ x, y: y2 + thickness, width: thickness, height: height - y2 - thickness });
    }
    if (bridge) {
      rectangles.push({ x, y: y1, width: thickness, height: 3 * thickness });
    }
  }
  return rectangles.filter((rect) => rect.width > 0 && rect.height > 0);
}

/** A double wall with a thick ledge to one side. */
const ledges: Readonly<Partial<Record<string, { wall: string; side: string }>>> = {
  "╤": { wall: "lr", side: "d" },
  "╧": { wall: "lr", side: "u" },
  "╟": { wall: "ud", side: "r" },
  "╢": { wall: "ud", side: "l" },
};

function ledgeRectangles(
  { wall, side }: { wall: string; side: string },
  width: number,
  height: number,
  thickness: number,
): PixelRect[] {
  const lines = doubleRectangles(wall, width, height, thickness);
  const half = Math.ceil(1.5 * thickness);
  const span = wall === "lr" ? Math.max(3, Math.round(width * 0.4)) : Math.round(height * 0.3);
  const centerX = Math.floor(width / 2);
  const centerY = Math.floor(height / 2);
  const ledge =
    side === "d"
      ? { x: centerX - Math.floor(span / 2), y: centerY, width: span, height: height - centerY }
      : side === "u"
        ? { x: centerX - Math.floor(span / 2), y: 0, width: span, height: centerY }
        : side === "r"
          ? { x: centerX, y: centerY - Math.floor(span / 2), width: width - centerX, height: span }
          : { x: 0, y: centerY - Math.floor(span / 2), width: centerX, height: span };
  // It stops short of the next cell, so it reads as a thing and not as another wall.
  const gap = wall === "lr" ? Math.round(height * 0.14) : 0;
  return [
    ...lines,
    {
      x: ledge.x + (side === "l" ? gap : side === "r" ? half : 0),
      y: ledge.y + (side === "u" ? gap : side === "d" ? half : 0),
      width: ledge.width - (wall === "ud" ? gap + (side === "r" ? half : 0) : 0),
      height: ledge.height - (wall === "lr" ? gap + (side === "d" ? half : 0) : 0),
    },
  ];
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
  if (ch === "▌" || ch === "▐") {
    const split = Math.ceil(width / 2);
    return ch === "▌"
      ? [{ x: 0, y: 0, width: split, height }]
      : [{ x: split, y: 0, width: width - split, height }];
  }
  if (ch === "▀") {
    return [{ x: 0, y: 0, width, height: Math.ceil(height / 2) }];
  }
  if (ch === "▄") {
    const split = Math.ceil(height / 2);
    return [{ x: 0, y: split, width, height: height - split }];
  }
  const ledge = Object.hasOwn(ledges, ch) ? ledges[ch] : undefined;
  if (ledge) {
    return ledgeRectangles(ledge, width, height, Math.max(1, Math.round(pixelRatio)));
  }
  const doubled = Object.hasOwn(doubleBranches, ch) ? doubleBranches[ch] : undefined;
  const line = doubled ?? (Object.hasOwn(branches, ch) ? branches[ch] : undefined);
  if (!line) {
    return;
  }

  const doubleThickness = Math.min(
    Math.floor(Math.min(width, height) / 3),
    Math.max(1, Math.round(pixelRatio)),
  );
  if (doubled && doubleThickness > 0) {
    return doubleRectangles(line, width, height, doubleThickness);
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

/** Parts of a cell for the bits of CELL_QUARTERS; the split goes through the middle of a wall line. */
export function quarterRectangles(
  quarters: number,
  width: number,
  height: number,
): readonly PixelRect[] {
  const x = Math.floor(width / 2);
  const y = Math.floor(height / 2);
  return [
    { x: 0, y: 0, width: x, height: y },
    { x, y: 0, width: width - x, height: y },
    { x, y, width: width - x, height: height - y },
    { x: 0, y, width: x, height: height - y },
  ].filter((_, index) => quarters & (1 << index));
}
