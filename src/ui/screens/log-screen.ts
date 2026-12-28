import type { Translator } from "../../i18n";
import type { CalendarStart } from "../../sim/core/calendar";
import type { LogEntry } from "../../sim/events/log";
import type { LogKind } from "../../sim/events/log-kind";
import { drawRustyFrame } from "../hardware";
import { formatGameDate } from "../game-time";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import { foldLog, logMark } from "../widgets/log-entry";
import type { ColoredPart } from "../widgets/text";
import {
  drawTextParts,
  engrave,
  print,
  printRight,
  shortcut,
  wrapTextParts,
} from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

const MARGIN = 3;
const TOP = 3;
const GLASS = "hudGlass" satisfies ColorId;
const SIGN_X = MARGIN + 7;
const WORDS_X = SIGN_X + 2;

const filters: readonly { id: string; kinds?: ReadonlySet<LogKind | undefined> }[] = [
  { id: "all" },
  { id: "fight", kinds: new Set(["hurt", "dodge", "hit", "miss", "alert"]) },
  { id: "finds", kinds: new Set(["find", "quest"]) },
  { id: "voices", kinds: new Set(["word", "psi"]) },
];

type Row =
  | { readonly type: "gap" }
  | { readonly type: "head"; readonly place: string; readonly date: string }
  | {
      readonly type: "line";
      readonly parts: readonly ColoredPart[];
      readonly words: ColorId;
      /** Only the first row of a message has the time and the sign. */
      readonly first?: { readonly time: string; readonly sign: string; readonly tone: ColorId };
    };

/** The journal as a recorder keeps it: hours and words, parted by places and days. */
export function createLogScreen(
  stack: ScreenStack,
  text: Translator,
  entries: readonly LogEntry[],
  calendar?: CalendarStart,
): Screen {
  let offsetFromEnd = 0;
  let maxOffset = 0;
  let page = 1;
  let filter = 0;
  let tabs: { area: Rect; index: number }[] = [];

  function scroll(lines: number): void {
    offsetFromEnd = Math.max(0, Math.min(maxOffset, offsetFromEnd + lines));
  }

  function choose(index: number): void {
    if (filters[index]) {
      filter = index;
      offsetFromEnd = 0;
    }
  }

  function rows(width: number): Row[] {
    const { kinds } = filters[filter]!;
    const result: Row[] = [];
    let head: string | undefined;
    for (const { entry, count } of foldLog(
      entries.filter(({ kind }) => !kinds || kinds.has(kind)),
    )) {
      const { day, month, time } = formatGameDate(entry.at, calendar);
      const date = text.t("ui.log.date", { day, month: `ui.calendar.month.${month}` });
      const place = entry.place ? text.t(entry.place) : "";
      if (head !== `${place}/${date}`) {
        head = `${place}/${date}`;
        if (result.length) {
          result.push({ type: "gap" });
        }
        result.push({ type: "head", place, date });
      }
      const { sign, tone, words } = logMark(entry);
      const parts: ColoredPart[] = [...text.parts(entry.key, entry.params)];
      if (count > 1) {
        parts.push({ text: ` ×${count}`, tone: "hero" });
      }
      wrapTextParts(parts, width).forEach((line, index) => {
        result.push({
          type: "line",
          parts: line,
          words,
          ...(index === 0 && { first: { time, sign, tone } }),
        });
      });
    }
    return result;
  }

  function drawHead(term: Terminal): void {
    const right = term.cols - MARGIN;
    fill(term, { x: 1, y: 1, width: term.cols - 2, height: term.rows - 2 }, "hudGlass");
    drawRustyFrame(term, { x: 0, y: 0, width: term.cols, height: term.rows }, "log");
    engrave(term, MARGIN, 0, ` ${text.t("ui.log.title").toUpperCase()} `, "hero");
    tabs = [];
    let x = right;
    for (let index = filters.length - 1; index >= 0; index -= 1) {
      const label = `${index + 1} ${text.t(`ui.log.filter.${filters[index]!.id}`)}`;
      x -= [...label].length;
      const chosen = index === filter;
      print(term, x, 1, label, chosen ? "text" : "faint", GLASS);
      term.put(x, 1, String(index + 1), chosen ? "action" : "dim", GLASS);
      tabs.push({ area: { x, y: 1, width: [...label].length, height: 1 }, index });
      x -= 3;
    }
  }

  return {
    acceptsTab: true,
    onAction(action) {
      if (action.type === "cancel" || action.type === "openLog") {
        stack.pop();
      } else if (action.type === "move" && action.direction === "north") {
        scroll(1);
      } else if (action.type === "move" && action.direction === "south") {
        scroll(-1);
      } else if (action.type === "scrollText") {
        scroll(-action.delta * page);
      } else if (action.type === "switchPanel" || action.type === "cycleTarget") {
        const delta = action.type === "cycleTarget" ? action.delta : action.back ? -1 : 1;
        choose((filter + delta + filters.length) % filters.length);
      } else if (action.type === "selectNumber") {
        choose(action.number - 1);
      } else if (action.type === "pointer" && action.kind === "wheel") {
        scroll(-action.delta);
      } else if (action.type === "pointer" && action.kind === "click") {
        const tab = tabs.find(({ area }) => contains(area, action.cell));
        if (tab) {
          choose(tab.index);
        }
      }
    },
    render(term) {
      tabs = [];
      if (term.rows < 8 || term.cols < 60) {
        return;
      }
      drawHead(term);
      const footer = term.rows - 2;
      page = footer - 1 - TOP;
      const right = term.cols - MARGIN;
      const all = rows(right - WORDS_X);
      maxOffset = Math.max(0, all.length - page);
      scroll(0);
      const end = all.length - offsetFromEnd;
      if (!all.length) {
        print(term, MARGIN, TOP, text.t("ui.log.empty"), "dim", GLASS);
      }
      all.slice(Math.max(0, end - page), end).forEach((row, index) => {
        const y = TOP + index;
        if (row.type === "head") {
          for (let x = MARGIN; x < right; x += 1) {
            term.put(x, y, "─", "hudLine", GLASS);
          }
          if (row.place) {
            print(term, MARGIN, y, `${row.place.toUpperCase()} `, "wall", GLASS);
          }
          printRight(term, right - 1, y, ` ${row.date}`, "faint", GLASS);
        } else if (row.type === "line") {
          if (row.first) {
            print(term, MARGIN, y, row.first.time, "faint", GLASS);
            term.put(SIGN_X, y, row.first.sign, row.first.tone, GLASS);
          }
          drawTextParts(term, WORDS_X, y, right - WORDS_X, row.parts, row.words, GLASS);
        }
      });
      const scrollEnd = shortcut(term, MARGIN, footer, "↑ ↓", text.t("ui.log.scroll"), GLASS);
      shortcut(term, scrollEnd + 3, footer, "Esc", text.t("ui.close"), GLASS);
    },
  };
}
