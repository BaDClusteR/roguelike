import { drawSheet } from "./notebook-paper";
import type { ColorId, Terminal } from "./terminal";
import type { Rect } from "./widgets/box";
import { print } from "./widgets/text";

/** The book grows with the screen, up to 120 columns with its cover. */
const PAGE = { width: 59, height: 31 };
/** Columns at the side of the book taken by its bookmarks. */
export const MARK_WIDTH = 13;
const FOLD = 4;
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

/** Where the open book lies. With bookmarks there has to be room for them on the right. */
export function layBook(term: Terminal, marks = false): Book {
  const margin = MARK_WIDTH + 7;
  const roomy = term.cols >= 2 * PAGE.width + margin;
  const side = marks || roomy ? MARK_WIDTH : 0;
  const width = Math.min(PAGE.width, Math.floor((term.cols - side - 7) / 2));
  const top = tabRows(term) + 2;
  const height = Math.max(1, Math.min(PAGE.height, term.rows - 3 - top));
  const x = Math.max(3, Math.floor((term.cols - side - 2 * width) / 2));
  const y = Math.max(top, Math.floor((term.rows - 2 - height) / 2));
  return {
    cover: { x: x - 1, y: y - 1, width: 2 * width + 2, height: height + 2 },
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

/** Parts of the book on its upper edge. The open one is of the same paper as the page. */
export function drawBookTabs(
  term: Terminal,
  { cover }: Book,
  labels: readonly string[],
  open: number,
): Rect[] {
  const rows = tabRows(term);
  let x = cover.x + 3;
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
