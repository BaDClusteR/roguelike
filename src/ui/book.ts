import { grain } from "./grain";
import { drawSheet } from "./notebook-paper";
import type { ColorId, Terminal } from "./terminal";
import type { Rect } from "./widgets/box";
import { print } from "./widgets/text";

/** The book grows with the screen up to this page: higher than wide, a notebook and not an album. */
const PAGE = { width: 46, height: 31 };
export const FOLD = 4;
const tabColors: readonly ColorId[] = [
  "portraitCopper",
  "portraitSage",
  "portraitNavy",
  "portraitClay",
];

export interface Book {
  readonly cover: Rect;
  readonly pages: readonly [Rect, Rect];
}

const tabRows = (term: Terminal) => (term.rows >= 30 ? 2 : 1);

/** Where the open book lies. */
export function layBook(term: Terminal): Book {
  const width = Math.min(PAGE.width, Math.floor((term.cols - 7) / 2));
  const top = tabRows(term) + 2;
  const height = Math.max(1, Math.min(PAGE.height, term.rows - 3 - top));
  const x = Math.max(3, Math.floor((term.cols - 2 * width) / 2));
  const y = Math.max(top, Math.floor((term.rows - 2 - height) / 2));
  return {
    cover: { x: x - 2, y: y - 1, width: 2 * width + 4, height: height + 2 },
    pages: [
      { x, y, width, height },
      { x: x + width, y, width, height },
    ],
  };
}

export function drawCover(term: Terminal, { cover }: Book): void {
  for (let row = cover.y; row < cover.y + cover.height; row += 1) {
    print(term, cover.x, row, " ".repeat(cover.width), "bookInk", "bookCover");
  }
  term.tint({ ...cover, height: 1 }, [
    { color: "bookCoverLight", opacity: 1, backgroundOnly: true, band: [0, 0.3] },
  ]);
  term.tint({ ...cover, y: cover.y + cover.height - 1, height: 1 }, [
    { color: "bookCoverDark", opacity: 1, backgroundOnly: true, band: [0.6, 1] },
  ]);
}

/**
 * A book bent back on its spine so that only one page shows: the cover still sticks out around it,
 * and the spine runs along the left edge.
 */
export function drawBentBook(term: Terminal, page: Rect): void {
  const cover = { x: page.x - 2, y: page.y - 1, width: page.width + 3, height: page.height + 2 };
  drawCover(term, { cover, pages: [page, page] });
  term.tint({ x: cover.x, y: cover.y, width: 2, height: cover.height }, [
    { color: "bookCoverDark", opacity: 0.7, backgroundOnly: true },
  ]);
  // The headbands at both ends of the spine and the stitches between them.
  for (let row = cover.y; row < cover.y + cover.height; row += 1) {
    const end = row === cover.y || row === cover.y + cover.height - 1;
    term.letter(cover.x + 1, row, end ? "▪" : row % 3 === 0 ? "┊" : " ", "bookCoverLight");
  }
}

/** A clean ruled page with the shadow of the fold. */
export function drawLeaf(term: Terminal, { x, y, width, height }: Rect, left: boolean): void {
  drawSheet(term, { x, y, width, height }, left ? 41 : 43, { ruledFrom: 2, ruledTo: height - 1 });
  for (let fold = 0; fold < FOLD; fold += 1) {
    const at = left ? x + width - 1 - fold : x + fold;
    term.tint({ x: at, y, width: 1, height }, [
      { color: "bookCoverDark", opacity: (FOLD - fold) * 0.08, backgroundOnly: true },
    ]);
  }
}

export function drawFolio(term: Terminal, page: Rect, left: boolean, number: number): void {
  const folio = [...String(number)];
  const x = left ? page.x + 2 : page.x + page.width - 2 - folio.length;
  folio.forEach((ch, index) => term.letter(x + index, page.y + page.height - 1, ch, "bookFaded"));
}

const LEFT_HALF = 9;
const RIGHT_HALF = 6;

/**
 * The edges of the other leaves beside the open pages: the further into the book, the thicker the
 * left pile and the thinner the right one. `part` goes from 0 to 1.
 */
export function drawEdges(term: Terminal, { pages: [left, right] }: Book, part: number): void {
  const sides = [
    { x: left.x - 1, half: RIGHT_HALF, thick: part > 1 / 3 },
    { x: right.x + right.width, half: LEFT_HALF, thick: part < 2 / 3 },
  ];
  for (const { x, half, thick } of sides) {
    term.tint({ x, y: left.y, width: 1, height: left.height }, [
      { color: "bookShade", opacity: 1, backgroundOnly: true, ...(!thick && { quarters: half }) },
      ...(thick
        ? [
            {
              color: "bookCoverDark" as const,
              opacity: 0.18,
              backgroundOnly: true as const,
              quarters: half,
            },
          ]
        : []),
    ]);
  }
}

/** How long one leaf turns, in milliseconds, and how much later the next one of a pile starts. */
const LEAF_TIME = 260;
const LEAF_GAP = 65;

export const turningTime = (leaves: number): number => LEAF_TIME + (leaves - 1) * LEAF_GAP;

/** How far each leaf of the pile has gone, from 0 to 1. The first one is ahead. */
export function turningLeaves(leaves: number, progress: number): number[] {
  const spent = progress * turningTime(leaves);
  return Array.from({ length: leaves }, (_, index) =>
    Math.max(0, Math.min(1, (spent - index * LEAF_GAP) / LEAF_TIME)),
  );
}

/** The leaves in the air. They cover what lies under them and get narrower up to the middle. */
export function drawTurning(
  term: Terminal,
  { pages: [{ x, y, width, height }] }: Book,
  turned: readonly number[],
  forward: boolean,
): void {
  const flying = turned
    .map((part, index) => ({ part: part * part * (3 - 2 * part), index }))
    .filter(({ part }) => part > 0 && part < 1);
  // On the side they leave, the first leaf is on top; where they land, it is the last one.
  const order = [
    ...flying.filter(({ part }) => part < 0.5).reverse(),
    ...flying.filter(({ part }) => part >= 0.5),
  ];
  const spine = x + width;
  for (const { part, index } of order) {
    const reach = Math.round(width * Math.cos(Math.PI * part)) * (forward ? 1 : -1);
    const size = Math.abs(reach);
    const start = reach > 0 ? spine : spine - size;
    for (let col = 0; col < size; col += 1) {
      const out = reach > 0 ? col / size : 1 - (col + 1) / size;
      const rim = col === (reach > 0 ? size - 1 : 0);
      const line = Math.floor(out * width);
      for (let row = 0; row < height; row += 1) {
        term.put(start + col, y + row, " ", "bookInk", rim ? "bookPaper" : "bookShade");
        // Somebody's writing runs by, too fast to read.
        const words =
          !rim &&
          row > 2 &&
          row < height - 3 &&
          line > 4 &&
          line < 14 + grain(index + 7, row, 1) * 24 &&
          grain(index + 11, row, 2) > 0.35 &&
          grain(index + 5, line >> 1, row) > 0.25;
        if (words) {
          term.letter(start + col, y + row, "~", "bookFaded");
        }
      }
      if (!rim) {
        term.tint({ x: start + col, y, width: 1, height }, [
          {
            color: "bookCoverDark",
            opacity: 0.05 + 0.3 * (1 - size / width) + 0.12 * (1 - out),
            backgroundOnly: true,
          },
        ]);
      }
    }
  }
}

/** Parts of the book on its upper edge. The open one is of the same paper as the page. */
export function drawBookTabs(
  term: Terminal,
  { cover }: Book,
  labels: readonly string[],
  open: number,
): Rect[] {
  const rows = tabRows(term);
  let x = cover.x + 4;
  return labels.map((label, index) => {
    const width = [...label].length + 4;
    const rect = { x, y: cover.y - rows, width, height: rows };
    const active = index === open;
    const color = active ? "bookPaper" : tabColors[index % tabColors.length]!;
    for (let row = 0; row < rows + (active ? 1 : 0); row += 1) {
      print(term, x, rect.y + row, " ".repeat(width), "bookInk", color);
    }
    print(term, x + 2, cover.y - 1, label, active ? "bookInk" : "portraitPale", color);
    x += width + 1;
    return rect;
  });
}
