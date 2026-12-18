import type { Translator } from "../../i18n";
import type { LocationId } from "../../sim/core/ids";
import type { Game } from "../../sim/game";
import type { ContentRegistry } from "../../sim/templates";
import { facilityTemplate } from "../../sim/world/facility";
import { notedCodes, UNKNOWN_PLACE } from "../found-codes";
import type { NotedCode } from "../found-codes";
import type { InputAction } from "../input/input";
import { drawSheet, writeByHand } from "../notebook-paper";
import type { ColorId, Terminal } from "../terminal";
import { contains } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { print, printRight, wrapText } from "../widgets/text";

export type AnimatePage = (paint: (progress: number | undefined) => void) => () => void;

const PAGE = { width: 42, height: 31 };
/** Rows of a page taken by its heading, folio and edges. */
const PAGE_MARGINS = 5;
const PLACE_X = 12;
const MARK_WIDTH = 13;
const marks: readonly ColorId[] = [
  "portraitNavy",
  "portraitSage",
  "portraitClay",
  "portraitSlate",
  "portraitCopper",
];

interface Chapter {
  readonly id: string;
  readonly title: string;
  readonly mark: string;
  readonly floors: { readonly title?: string; readonly codes: NotedCode[] }[];
}

type Line = { readonly at: number } & (
  { readonly heading: string } | { readonly code: NotedCode; readonly place: readonly string[] }
);

/**
 * The notebook with codes. Every place has a bookmark; when there are more of them than the book is
 * high, they first stand closer and then move along with the open one.
 */
export function createNotebook(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  animate?: AnimatePage,
) {
  let open: string | undefined;
  let spread = 0;
  let spreads = 1;
  let flip: { from: number; step: number; progress: number } | undefined;
  let stopFlip: (() => void) | undefined;
  let tabs: { id: string; rect: Rect }[] = [];
  let pages: Rect[] = [];

  const facilityOf = (location: LocationId) => facilityTemplate(content, location);

  function chapters(): Chapter[] {
    const { core } = game.state;
    const found = new Map<string, Chapter & { levels: Map<LocationId, NotedCode[]> }>();
    for (const code of notedCodes(core)) {
      const facility = facilityOf(code.location);
      const id = facility?.id ?? code.location;
      let chapter = found.get(id);
      if (!chapter) {
        const own = core.world?.locations[code.location]?.nameKey ?? `${code.location}.name`;
        const nameKey = facility?.nameKey ?? own;
        const short = nameKey.replace(/\.name$/u, ".short");
        chapter = {
          id,
          title: text.t(nameKey),
          mark: text.t(text.has(short) ? short : nameKey),
          floors: [],
          levels: new Map(),
        };
        found.set(id, chapter);
      }
      const level = chapter.levels.get(code.location) ?? [];
      level.push(code);
      chapter.levels.set(code.location, level);
    }
    return [...found.values()].map(({ levels, ...chapter }) => {
      const order = facilityOf([...levels.keys()][0]!);
      const depth = (id: LocationId) => order?.levels.findIndex((level) => level.id === id) ?? 0;
      return {
        ...chapter,
        floors: [...levels]
          .sort(([a], [b]) => depth(a) - depth(b))
          .map(([id, codes]) => ({
            codes,
            ...(order &&
              order.levels.length > 1 && {
                title: text.t("ui.notebook.level", { level: depth(id) + 1 }),
              }),
          })),
      };
    });
  }

  /** Lines of a chapter cut into pages. A heading never stays alone at the bottom. */
  function paginate(chapter: Chapter, rows: number, width: number): Line[][] {
    const result: Line[][] = [[]];
    let at = 0;
    const reserve = (height: number, keep = 0) => {
      if (at > 0 && at + height + keep > rows) {
        result.push([]);
        at = 0;
      }
      const start = at;
      at += height;
      return start;
    };
    for (const { title, codes } of chapter.floors) {
      if (title) {
        const start = reserve(2, 2);
        result.at(-1)!.push({ heading: title, at: start });
      }
      for (const code of codes) {
        const place = code.place
          ? wrapText(text.t(code.place).toLowerCase(), width - PLACE_X - 2).slice(0, 2)
          : [UNKNOWN_PLACE];
        const start = reserve(place.length + 1);
        result.at(-1)!.push({ code, place, at: start });
      }
    }
    return result;
  }

  function stop(): void {
    stopFlip?.();
    stopFlip = undefined;
    flip = undefined;
  }

  function show(id: string | undefined): void {
    stop();
    open = id;
    spread = 0;
  }

  function turn(step: 1 | -1): void {
    const next = spread + step;
    if (next < 0 || next >= spreads) {
      return;
    }
    stop();
    if (animate) {
      flip = { from: spread, step, progress: 0 };
      stopFlip = animate((progress) => {
        if (progress === undefined) {
          flip = stopFlip = undefined;
        } else if (flip) {
          flip.progress = progress;
        }
      });
    }
    spread = next;
  }

  function neighbor(step: number): void {
    const list = chapters();
    const index = list.findIndex(({ id }) => id === open);
    show(list[(Math.max(0, index) + step + list.length) % list.length]?.id);
  }

  function drawPage(
    term: Terminal,
    { x, y, width, height }: Rect,
    chapter: Chapter,
    list: readonly Line[][],
    number: number,
  ): void {
    const left = number % 2 === 0;
    drawSheet(term, { x, y, width, height }, left ? 41 : 43, {
      ruledFrom: 2,
      ruledTo: height - 1,
    });
    for (let fold = 0; fold < 4; fold += 1) {
      const at = left ? x + width - 1 - fold : x + fold;
      term.tint({ x: at, y, width: 1, height }, [
        { color: "bookCoverDark", opacity: (4 - fold) * 0.08, backgroundOnly: true },
      ]);
    }
    const lines = list[number];
    if (!lines) {
      return;
    }
    if (left) {
      const end = writeByHand(term, x + 3, y + 1, chapter.title, "bookInk", width - 4);
      term.tint({ x: x + 2, y: y + 1, width: end - x - 1, height: 1 }, [
        { color: "bookInk", opacity: 0.8, backgroundOnly: true, band: [0.9, 0.97] },
      ]);
    }
    for (const line of lines) {
      const row = y + 3 + line.at;
      if ("heading" in line) {
        writeByHand(term, x + 3, row, line.heading, "bookMargin", width - 5);
        continue;
      }
      const { digits, place, spent } = line.code;
      const ink = spent === "opened" ? "bookFaded" : "bookInk";
      const spaced = [...digits].join(" ");
      const placeX = x + Math.max(PLACE_X, spaced.length + 5);
      writeByHand(term, x + 3, row, spaced, ink);
      line.place.forEach((part, index) =>
        writeByHand(term, placeX, row + index, part, place ? ink : "bookRed"),
      );
      if (spent) {
        const pen = spent === "broken" ? "bookRed" : "bookInk";
        term.strike(x + 2, row, spaced.length + 2, pen);
        line.place.forEach((part, index) =>
          term.strike(placeX, row + index, [...part].length, pen),
        );
      }
    }
    const folio = [...String(number + 1)];
    const folioX = left ? x + 2 : x + width - 2 - folio.length;
    folio.forEach((ch, index) => term.letter(folioX + index, y + height - 1, ch, "bookFaded"));
  }

  /** The turning page covers what is under it and gets narrower up to the middle of the way. */
  function drawFlip(term: Terminal, { x, y, width, height }: Rect): void {
    if (!flip) {
      return;
    }
    const part = flip.step > 0 ? flip.progress : 1 - flip.progress;
    const reach = Math.round(width * Math.cos(Math.PI * part));
    const start = reach >= 0 ? x + width : x + width + reach;
    for (let col = 0; col < Math.abs(reach); col += 1) {
      const near = Math.abs(col / Math.max(1, Math.abs(reach)) - 0.5);
      for (let row = y; row < y + height; row += 1) {
        term.put(start + col, row, " ", "bookInk", "bookShade");
      }
      term.tint({ x: start + col, y, width: 1, height }, [
        { color: "bookCoverDark", opacity: 0.12 + 0.4 * near, backgroundOnly: true },
      ]);
    }
  }

  function drawTabs(term: Terminal, book: Rect, list: readonly Chapter[]): void {
    const room = book.height - 3;
    const roomy = list.length * 4 - 1 <= room;
    const step = roomy ? 4 : 2;
    const height = roomy ? 3 : 1;
    const fits = Math.max(1, Math.floor((room + 1) / step));
    const current = Math.max(
      0,
      list.findIndex(({ id }) => id === open),
    );
    // The first and the last bookmarks give way to the numbers of hidden ones.
    const hidden = list.length > fits;
    const shown = hidden ? Math.max(1, fits - 2) : fits;
    const first = hidden
      ? Math.max(0, Math.min(list.length - shown, current - Math.floor(shown / 2)))
      : 0;
    const x = book.x + book.width;
    const top = book.y + 2 + (hidden ? step : 0);
    const before = first;
    const after = list.length - first - shown;
    if (hidden && before > 0) {
      print(term, x + 1, book.y + 2, text.t("ui.notebook.above", { count: before }), "dim");
      tabs.push({
        id: list[first - 1]!.id,
        rect: { x, y: book.y + 2, width: MARK_WIDTH, height: 1 },
      });
    }
    list.slice(first, first + shown).forEach((chapter, index) => {
      const y = top + index * step;
      const active = chapter.id === open;
      const color = marks[(first + index) % marks.length]!;
      const width = active ? MARK_WIDTH : MARK_WIDTH - 2;
      const rect = { x, y, width, height };
      for (let row = y; row < y + height; row += 1) {
        print(term, x, row, " ".repeat(width), "bookInk", active ? "bookPaper" : color);
        term.put(x, row, " ", "bookInk", color);
      }
      const letters = [...chapter.mark.toUpperCase()];
      const label =
        letters.length > width - 3 ? `${letters.slice(0, width - 4).join("")}…` : letters.join("");
      print(
        term,
        x + 2,
        y + Math.floor(height / 2),
        label,
        active ? "bookInk" : "portraitPale",
        active ? "bookPaper" : color,
      );
      tabs.push({ id: chapter.id, rect });
    });
    if (hidden && after > 0) {
      const y = top + shown * step;
      print(term, x + 1, y, text.t("ui.notebook.below", { count: after }), "dim");
      tabs.push({ id: list[first + shown]!.id, rect: { x, y, width: MARK_WIDTH, height: 1 } });
    }
  }

  return {
    hasCodes: () => notedCodes(game.state.core).length > 0,
    /** Opens at the place where the hero is now, if something is written about it. */
    enter(): void {
      const { location } = game.state;
      const here = facilityOf(location.id)?.id ?? location.id;
      const list = chapters();
      show((list.find(({ id }) => id === here) ?? list.at(-1))?.id);
    },
    stop,
    onAction(action: InputAction): void {
      if (action.type === "move") {
        if (action.direction === "west" || action.direction === "east") {
          turn(action.direction === "west" ? -1 : 1);
        } else if (action.direction === "north" || action.direction === "south") {
          neighbor(action.direction === "north" ? -1 : 1);
        }
      } else if (action.type === "scrollText") {
        turn(action.delta < 0 ? -1 : 1);
      } else if (action.type === "pointer" && action.kind === "wheel") {
        turn(action.delta < 0 ? -1 : 1);
      } else if (action.type === "pointer" && action.kind === "click") {
        const tab = tabs.find(({ rect }) => contains(rect, action.cell));
        if (tab) {
          show(tab.id);
        } else {
          const page = pages.findIndex((rect) => contains(rect, action.cell));
          if (page >= 0) {
            turn(page === 0 ? -1 : 1);
          }
        }
      }
    },
    render(term: Terminal): void {
      tabs = [];
      const list = chapters();
      const chapter = list.find(({ id }) => id === open) ?? list[0];
      if (!chapter) {
        return;
      }
      open = chapter.id;
      const width = Math.min(PAGE.width, Math.floor((term.cols - MARK_WIDTH - 7) / 2));
      const height = Math.min(PAGE.height, term.rows - 6);
      const book = {
        x: Math.max(3, Math.floor((term.cols - MARK_WIDTH - 2 * width) / 2)),
        y: Math.max(2, Math.floor((term.rows - 2 - height) / 2)),
        width: 2 * width,
        height,
      };
      pages = [0, 1].map((side) => ({ x: book.x + side * width, y: book.y, width, height }));
      const lines = paginate(chapter, height - PAGE_MARGINS, width);
      spreads = Math.max(1, Math.ceil(lines.length / 2));
      spread = Math.min(spread, spreads - 1);

      const cover = { x: book.x - 1, y: book.y - 1, width: book.width + 2, height: height + 2 };
      for (let row = cover.y; row < cover.y + cover.height; row += 1) {
        print(term, cover.x, row, " ".repeat(cover.width), "bookInk", "bookCover");
      }
      term.tint({ ...cover, height: 1 }, [
        { color: "bookCoverLight", opacity: 1, backgroundOnly: true, band: [0, 0.3] },
      ]);
      term.tint({ ...cover, y: cover.y + cover.height - 1, height: 1 }, [
        { color: "bookCoverDark", opacity: 1, backgroundOnly: true, band: [0.6, 1] },
      ]);
      drawTabs(term, cover, list);
      const from = flip?.from ?? spread;
      const [left, right] = flip && flip.step > 0 ? [from, spread] : [spread, from];
      drawPage(term, pages[0]!, chapter, lines, 2 * left!);
      drawPage(term, pages[1]!, chapter, lines, 2 * right! + 1);
      drawFlip(term, pages[0]!);
      const last = book.y + height - 1;
      if (!flip && spread < spreads - 1) {
        term.letter(book.x + book.width - 6, last, "→", "bookMargin");
      }
      if (!flip && spread > 0) {
        term.letter(book.x + 5, last, "←", "bookMargin");
      }
      if (spreads > 1) {
        printRight(
          term,
          term.cols - 4,
          0,
          ` ${text.t("ui.notebook.spread", { page: spread + 1, total: spreads })} `,
          "dim",
        );
      }
    },
  };
}
