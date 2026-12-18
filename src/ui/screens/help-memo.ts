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
const PAGE = { x: MEMO_SEAM + 3, width: 47, top: 3, picture: 6, bottom: 20 };
const LIST = { top: 4, bottom: 21 };

/** How many rows the page takes between its heading and the page marks. */
export function memoPageHeight(text: Translator, page: MemoPage): number {
  const lines = memoLines(text, page.textKey, PAGE.width).length;
  return lines + (page.picture ? page.picture.rows.length + 1 : 0);
}
export const MEMO_PAGE = { width: PAGE.width, height: PAGE.bottom - PAGE.picture - 1 } as const;

type Row = { readonly title: string; readonly count: string } | { readonly topic?: MemoTopic };

export function createMemoPanel(memo: Memo, text: Translator, requested?: string) {
  const places = memoPlaces(memo.sections);
  const reachable = () => places.filter(({ topic }) => memo.isOpen(topic));
  let current =
    reachable().find(({ topic }) => topic.id === requested) ??
    reachable().find(({ topic }) => memo.isUnread(topic)) ??
    reachable()[0];
  let page = 0;
  let offset = 0;
  let clicks: { area: Rect; act: () => void }[] = [];

  function show(next: typeof current, last = false): void {
    if (next) {
      current = next;
      page = last ? next.topic.pages.length - 1 : 0;
    }
  }

  function turnTopic(delta: -1 | 1, last = false): void {
    const open = reachable();
    const index = open.findIndex(({ topic }) => topic === current?.topic);
    show(open[index + delta], last);
  }

  function turnPage(delta: -1 | 1): void {
    const next = page + delta;
    if (current && next >= 0 && next < current.topic.pages.length) {
      page = next;
    } else {
      // Reading goes on from one topic to the next.
      turnTopic(delta, delta === -1);
    }
  }

  function listRows(): Row[] {
    return memo.sections.flatMap(({ titleKey, topics }, index): Row[] => {
      const open = topics.filter((topic) => memo.isOpen(topic));
      return [
        ...(index ? [{}] : []),
        {
          title: open.length ? text.t(titleKey).toUpperCase() : "▒▒▒▒▒▒▒▒▒",
          count: open.length ? `${open.length}/${topics.length}` : "",
        },
        ...open.map((topic) => ({ topic })),
      ];
    });
  }

  function drawList(term: Terminal, { x, y }: CellPosition): void {
    const rows = listRows();
    const height = LIST.bottom - LIST.top + 1;
    const chosen = rows.findIndex((row) => "topic" in row && row.topic === current?.topic);
    offset = Math.max(0, Math.min(offset, rows.length - height));
    if (chosen >= 0) {
      // The heading of the section stays in sight together with its first topic.
      offset = Math.min(offset, Math.max(0, chosen - 1));
      offset = Math.max(offset, chosen - height + 1);
    }
    rows.slice(offset, offset + height).forEach((row, line) => {
      const top = y + LIST.top + line;
      if ("title" in row) {
        print(term, x + 2, top, row.title, row.count ? "dim" : "faint");
        printRight(term, x + MEMO_SEAM - 2, top, row.count, "faint");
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
      print(term, x + 2, y + LIST.top - 1, "▲", "faint");
    }
    if (offset + height < rows.length) {
      print(term, x + 2, y + LIST.bottom + 1, "▼", "faint");
    }
  }

  function drawPage(term: Terminal, { x, y }: CellPosition): void {
    const shown = current?.topic.pages[page];
    if (!current || !shown) {
      return;
    }
    const { topic, number } = current;
    const left = x + PAGE.x;
    const right = left + PAGE.width - 1;
    print(term, left, y + PAGE.top, text.t(topic.titleKey).toUpperCase(), "hero");
    printRight(term, right, y + PAGE.top, `§ ${number}`, "dim");
    print(term, left, y + PAGE.top + 1, text.t(shown.titleKey), "text");
    print(term, left, y + PAGE.top + 2, "─".repeat(PAGE.width), "faint");
    let row = y + PAGE.picture;
    if (shown.picture) {
      row += drawMemoPicture(term, left, row, shown.picture) + 1;
    }
    for (const line of memoLines(text, shown.textKey, PAGE.width)) {
      drawTextParts(term, left, row, PAGE.width, line, "text");
      row += 1;
    }
    const count = topic.pages.length;
    if (count > 1) {
      topic.pages.forEach((_, index) => {
        const area = { x: left + index * 2, y: y + PAGE.bottom, width: 1, height: 1 };
        term.put(area.x, area.y, index === page ? "●" : "○", index === page ? "item" : "dim");
        clicks.push({ area, act: () => (page = index) });
      });
      const label = text.t("ui.memo.page", { page: page + 1, count });
      printRight(term, right, y + PAGE.bottom, label, "dim");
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
    render(term: Terminal, box: CellPosition): void {
      clicks = [];
      drawList(term, box);
      drawPage(term, box);
    },
  };

  function noteReading(): void {
    if (current && page === current.topic.pages.length - 1) {
      memo.markRead(current.topic);
    }
  }
}
