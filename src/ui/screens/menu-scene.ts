import { grain } from "../grain";
import type { CellPosition, Terminal } from "../terminal";
import { BLOCK_LETTER_ROWS, drawBlockLetters } from "../widgets/block-letters";

// The picture of the main menu: a courier on the road to a settlement at night. Everything is
// counted from the middle of the horizon, so a larger window only shows more sky, more ground and
// more houses on both sides, and nothing jumps while the window is being resized.

export interface SceneLayout {
  readonly middle: number;
  // The first row of the ground.
  readonly horizon: number;
}

// The skyline that fits the smallest window, left to right. Heights are in half cells.
const SKYLINE = "33344443333333733333344444333222111111111111111222224454454454454434445555444333";
const HALF = SKYLINE.length / 2;
const SKYLINE_ROWS = 4;
// Columns from the middle.
const BEACON = -26;
const WINDOWS = [
  { x: 17, upper: true },
  { x: 21, upper: false },
];
const ROAD = 18;
const COURIER = { x: 14, depth: 3 };
const LETTER_STEP = 7;

export function sceneLayout(term: Terminal): SceneLayout {
  return { middle: Math.floor(term.cols / 2), horizon: Math.floor(term.rows / 2) };
}

// Houses with low ground between them that go on from the edge of the fixed part, always the
// same ones for the same side.
function outskirts(side: -1 | 1, count: number, start: number): number[] {
  const heights: number[] = [];
  let ground = start;
  let roof = 0;
  for (let block = 0; heights.length < count; block += 1) {
    const roll = (index: number) => grain(905 + side, block, index);
    ground = Math.max(1, Math.min(3, ground + (roll(0) < 0.5 ? -1 : 1)));
    heights.push(...Array.from({ length: 2 + Math.floor(roll(1) * 7) }, () => ground));
    const width = 4 + Math.floor(roll(2) * 6);
    const height = 4 + Math.floor(roll(3) * 3);
    // Two houses of one height in a row would read as one long wall.
    roof = height === roof ? (height === 4 ? 5 : height - 1) : height;
    const house = Array.from({ length: width }, () => roof);
    const detail = roll(4);
    if (detail < 0.4) {
      house[1 + Math.floor(roll(5) * (width - 2))] = roof + 1;
    } else if (detail < 0.7) {
      // A corner has fallen in.
      house[0] = roof - 2;
      house[1] = roof - 1;
    }
    heights.push(...house);
  }
  return heights.slice(0, count);
}

export function skyline(cols: number): number[] {
  const fixed = [...SKYLINE].map(Number);
  const left = Math.max(0, Math.floor(cols / 2) - HALF);
  const right = Math.max(0, cols - left - fixed.length);
  return [
    ...outskirts(-1, left, fixed[0]!).reverse(),
    ...fixed,
    ...outskirts(1, right, fixed.at(-1)!),
  ];
}

export function drawMenuScene(term: Terminal, title: string): void {
  const { middle, horizon } = sceneLayout(term);
  const bottom = term.rows - 1;
  const heights = skyline(term.cols);
  const widthOf = (words: string) => [...words].length * LETTER_STEP - 2;
  // A long name goes in one line where there is room for it, otherwise word under word.
  const lines = widthOf(title) + 8 <= term.cols ? [title] : title.split(" ");
  const height = lines.length * (BLOCK_LETTER_ROWS + 1) - 1;
  const heading = {
    x: middle - Math.ceil(Math.max(...lines.map(widthOf)) / 2),
    y: Math.max(lines.length > 1 ? 1 : 3, Math.floor((horizon - SKYLINE_ROWS - height + 3) * 0.4)),
  };
  const overHeading = ({ x, y }: CellPosition) =>
    Math.abs(x - middle) <= middle - heading.x + 1 && y >= heading.y - 1 && y <= heading.y + height;

  for (let x = 0; x < term.cols; x += 1) {
    const height = heights[x]!;
    for (let y = 0; y < horizon; y += 1) {
      const level = 2 * (horizon - 1 - y);
      if (height > level) {
        term.put(x, y, "▀", height > level + 1 ? "memory" : "background", "memory");
      } else if (grain(911, x - middle, level) < 0.06 && !overHeading({ x, y })) {
        const bright = grain(912, x - middle, level) < 0.15;
        term.put(x, y, grain(913, x - middle, level) < 0.2 ? "·" : ".", bright ? "dim" : "faint");
      }
    }
    for (let y = horizon; y < bottom; y += 1) {
      const depth = y - horizon;
      if (grain(921, x - middle, depth) < 0.06) {
        const grass = grain(922, x - middle, depth) < 0.25;
        term.put(x, y, grass ? '"' : ".", grass ? "lurk" : "memory");
      }
    }
  }

  const put = (x: number, y: number, ch: string, color: "faint" | "hero") => {
    if (x >= 0 && x < term.cols && y < bottom) {
      term.put(x, y, ch, color);
    }
  };
  for (let y = horizon; y < bottom; y += 1) {
    const depth = y - horizon;
    const x = middle + ROAD;
    put(x - 1 - Math.round(depth * 2.35), y, "/", "faint");
    put(x + 1 + Math.round(depth * 0.15), y, "\\", "faint");
    if (depth % 3 === 1) {
      put(x - Math.round(depth * 1.1), y, "'", "faint");
    }
  }
  put(middle + COURIER.x, horizon + COURIER.depth, "@", "hero");

  term.put(middle + BEACON, horizon - 4, "▀", "danger", "memory");
  for (const { x, upper } of WINDOWS) {
    const [top, low] = upper ? (["warn", "memory"] as const) : (["memory", "warn"] as const);
    term.put(middle + x, horizon - 2, "▀", top, low);
  }
  lines.forEach((line, index) => {
    const x = middle - Math.ceil(widthOf(line) / 2);
    drawBlockLetters(
      term,
      x,
      heading.y + index * (BLOCK_LETTER_ROWS + 1),
      line,
      "hero",
      LETTER_STEP,
    );
  });
}
