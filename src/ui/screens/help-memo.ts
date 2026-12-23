import type { MemoPage, MemoTopic } from "../../content/memo/types";
import type { Translator } from "../../i18n";
import type { InputAction } from "../input/input";
import type { Memo } from "../memo";
import { memoPlaces } from "../memo";
import { memoLines } from "../memo-text";
import type { CellPosition, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, highlightRow } from "../widgets/box";
import { drawMemoPicture } from "../widgets/memo-picture";
import { drawTextParts, print, printRight } from "../widgets/text";

/** The column of the line between the list and the page. */
export const MEMO_SEAM = 27;
// The heading of the topic, a blank line, then the pages.
const PAGE = { x: MEMO_SEAM + 3, width: 47, top: 3, picture: 7, bottom: 21 };
/** Two blank lines between the pages of one sheet, then the title of the next one and its rule. */
const PAGE_GAP = 2;
const PAGE_HEAD = 2;
const LIST_TOP = 4;
/** Longer lines are hard to follow. */
const WIDEST = 72;

/** How many rows the page takes between its heading and the page marks. */
export function memoPageHeight(
  text: Translator,
  page: MemoPage,
  width: number = PAGE.width,
): number {
  const lines = memoLines(text, page.textKey, width).length;
  return lines + (page.picture ? page.picture.rows.length + 1 : 0);
}
export const MEMO_PAGE = { width: PAGE.width, height: PAGE.bottom - PAGE.picture - 1 } as const;

type Row = { readonly title: string } | { readonly topic?: MemoTopic };

export function createMemoPanel(memo: Memo, text: Translator, requested?: string) {
  const places = memoPlaces(memo.sections);
  const reachable = () => places.filter(({ topic }) => memo.isOpen(topic));
  let current =
    reachable().find(({ topic }) => topic.id === requested) ??
    reachable().find(({ topic }) => memo.isUnread(topic)) ??
    reachable()[0];
  let page = 0;
  let offset = 0;
  let size = { width: PAGE.width, bottom: PAGE.bottom, list: PAGE.bottom };
  let clicks: { area: Rect; act: () => void }[] = [];

  /** On a tall sheet the next pages go under the first one, as many as fit whole. */
  function spreads(topic: MemoTopic): MemoPage[][] {
    const room = size.bottom - PAGE.picture - 1;
    const sheets: MemoPage[][] = [];
    let used = 0;
    for (const entry of topic.pages) {
      const height = memoPageHeight(text, entry, size.width);
      const sheet = sheets.at(-1);
      const taken = PAGE_GAP + PAGE_HEAD + height;
      if (sheet && used + taken <= room) {
        sheet.push(entry);
        used += taken;
      } else {
        sheets.push([entry]);
        used = height;
      }
    }
    return sheets;
  }

  function show(next: typeof current, last = false): void {
    if (next) {
      current = next;
      page = last ? spreads(next.topic).length - 1 : 0;
    }
  }

  function turnTopic(delta: -1 | 1, last = false): void {
    const open = reachable();
    const index = open.findIndex(({ topic }) => topic === current?.topic);
    show(open[index + delta], last);
  }

  function turnPage(delta: -1 | 1): void {
    const next = page + delta;
    if (current && next >= 0 && next < spreads(current.topic).length) {
      page = next;
    } else {
      // Reading goes on from one topic to the next.
      turnTopic(delta, delta === -1);
    }
  }

  /** Only what is open: nothing here tells that there is more. */
  function listRows(): Row[] {
    return memo.sections
      .map(({ titleKey, topics }) => ({
        title: text.t(titleKey).toUpperCase(),
        open: topics.filter((topic) => memo.isOpen(topic)),
      }))
      .filter(({ open }) => open.length)
      .flatMap(({ title, open }, index): Row[] => [
        ...(index ? [{}] : []),
        { title },
        ...open.map((topic) => ({ topic })),
      ]);
  }

  function drawList(term: Terminal, { x, y }: CellPosition): void {
    const rows = listRows();
    const height = size.list - LIST_TOP + 1;
    const chosen = rows.findIndex((row) => "topic" in row && row.topic === current?.topic);
    offset = Math.max(0, Math.min(offset, rows.length - height));
    if (chosen >= 0) {
      // The heading of the section stays in sight together with its first topic.
      offset = Math.min(offset, Math.max(0, chosen - 1));
      offset = Math.max(offset, chosen - height + 1);
    }
    rows.slice(offset, offset + height).forEach((row, line) => {
      const top = y + LIST_TOP + line;
      if ("title" in row) {
        print(term, x + 2, top, row.title, "dim");
      } else if (row.topic) {
        const { topic } = row;
        const here = topic === current?.topic;
        if (here) {
          highlightRow(term, x + 2, top, MEMO_SEAM - 3);
        }
        const background = here ? "selection" : undefined;
        print(term, x + 4, top, text.t(topic.titleKey), here ? "hero" : "text", background);
        if (memo.isUnread(topic)) {
          print(term, x + MEMO_SEAM - 2, top, "•", "item", background);
        }
        clicks.push({
          area: { x: x + 1, y: top, width: MEMO_SEAM - 1, height: 1 },
          act: () => show(places.find((place) => place.topic === topic)),
        });
      }
    });
    if (offset > 0) {
      print(term, x + 2, y + LIST_TOP - 1, "▲", "faint");
    }
    if (offset + height < rows.length) {
      print(term, x + 2, y + size.list + 1, "▼", "faint");
    }
  }

  function drawPage(term: Terminal, { x, y }: CellPosition): void {
    if (!current) {
      return;
    }
    const { topic } = current;
    const sheets = spreads(topic);
    // A window that has grown holds more on one sheet.
    page = Math.min(page, sheets.length - 1);
    const left = x + PAGE.x;
    const { width } = size;
    const right = left + width - 1;
    print(term, left, y + PAGE.top, text.t(topic.titleKey).toUpperCase(), "hero");
    let row = y + PAGE.picture - PAGE_HEAD;
    for (const { titleKey, picture, textKey } of sheets[page] ?? []) {
      print(term, left, row, text.t(titleKey), "text");
      print(term, left, row + 1, "─".repeat(width), "faint");
      row += PAGE_HEAD;
      if (picture) {
        row += drawMemoPicture(term, left, row, picture) + 1;
      }
      for (const line of memoLines(text, textKey, width)) {
        drawTextParts(term, left, row, width, line, "text");
        row += 1;
      }
      row += PAGE_GAP;
    }
    const count = sheets.length;
    if (count > 1) {
      const marks = y + size.bottom;
      sheets.forEach((_, index) => {
        const area = { x: left + index * 2, y: marks, width: 1, height: 1 };
        term.put(area.x, area.y, index === page ? "●" : "○", index === page ? "item" : "dim");
        clicks.push({ area, act: () => (page = index) });
      });
      const label = text.t("ui.memo.page", { page: page + 1, count });
      printRight(term, right, marks, label, "dim");
    }
  }

  return {
    onAction(action: InputAction): void {
      if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          turnTopic(action.direction === "north" ? -1 : 1);
        } else if (action.direction === "west" || action.direction === "east") {
          turnPage(action.direction === "west" ? -1 : 1);
        }
      } else if (action.type === "scrollText") {
        turnPage(action.delta);
      } else if (action.type === "confirm" || action.type === "wait") {
        turnPage(1);
      } else if (action.type === "pointer" && action.kind === "wheel") {
        turnTopic(action.delta);
      } else if (action.type === "pointer" && action.kind === "click") {
        const { cell } = action;
        clicks.find(({ area }) => contains(area, cell))?.act();
      }
      noteReading();
    },
    /** A topic counts as read when its last page has been on the screen. */
    noteReading,
    render(term: Terminal, box: Rect): void {
      clicks = [];
      size = {
        width: Math.min(WIDEST, box.width - PAGE.x - 3),
        bottom: box.height - 4,
        list: box.height - 4,
      };
      drawList(term, box);
      drawPage(term, box);
    },
  };

  function noteReading(): void {
    if (current && page === spreads(current.topic).length - 1) {
      memo.markRead(current.topic);
    }
  }
}
