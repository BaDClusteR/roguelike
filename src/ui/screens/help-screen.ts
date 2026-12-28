import type { Translator } from "../../i18n";
import { bindings } from "../input/bindings";
import { drawPlate } from "../hardware";
import type { Memo } from "../memo";
import { centered, contains } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { print, printRight } from "../widgets/text";
import { drawKeySheet } from "./help-keys";
import { createMemoPanel, MEMO_SEAM } from "./help-memo";
import { drawSignSheet } from "./help-signs";
import type { Screen, ScreenStack } from "./screen-stack";

export type HelpTab = "keys" | "signs" | "memo";

export interface HelpOptions {
  /** Without a memo the help has only the keys and the signs. */
  readonly memo?: Memo;
  readonly tab?: HelpTab;
  /** The topic of the memo to open at. */
  readonly topic?: string;
  readonly source?: typeof bindings;
}

/** The smallest sheet; a bigger window gives it more air and more of the memo at once. */
const SMALL = { width: 80, height: 25 };
const LARGE = { width: 112, height: 37 };
const MARGIN = { x: 4, y: 2 };

function sheetSize(cols: number, rows: number) {
  return {
    width: Math.max(SMALL.width, Math.min(LARGE.width, cols - 2 * MARGIN.x)),
    height: Math.max(SMALL.height, Math.min(LARGE.height, rows - 2 * MARGIN.y)),
  };
}

export function createHelpScreen(
  stack: ScreenStack,
  text: Translator,
  { memo, tab: first = "keys", topic, source = bindings }: HelpOptions = {},
): Screen {
  const tabs: readonly HelpTab[] = memo ? ["keys", "signs", "memo"] : ["keys", "signs"];
  let tab = tabs.includes(first) ? first : "keys";
  const panel = memo && createMemoPanel(memo, text, topic);
  let tabAreas: { area: Rect; tab: HelpTab }[] = [];

  function open(next: HelpTab): void {
    tab = next;
    if (tab === "memo") {
      panel?.noteReading();
    }
  }
  open(tab);

  function drawTabs(term: Parameters<Screen["render"]>[0], box: Rect): void {
    let x = box.x + 3;
    tabAreas = tabs.map((name) => {
      const label = ` ${text.t(`ui.help.tab.${name}`).toUpperCase()} `;
      const here = name === tab;
      const width = [...label].length;
      print(term, x, box.y + 1, label, here ? "background" : "dim", here ? "text" : undefined);
      if (name === "memo" && memo?.hasUnread) {
        print(term, x + width, box.y + 1, "•", "item");
      }
      const area = { x, y: box.y + 1, width, height: 1 };
      x += width + 1;
      return { area, tab: name };
    });
    printRight(term, box.x + box.width - 4, box.y + 1, text.t("ui.help.tabs"), "dim");
    print(term, box.x + 1, box.y + 2, "─".repeat(box.width - 2), "faint");
  }

  function drawMemoLines(term: Parameters<Screen["render"]>[0], box: Rect): void {
    const x = box.x + MEMO_SEAM;
    term.put(x, box.y + 2, "┬", "faint");
    const line = box.height - 3;
    for (let row = 3; row < line; row += 1) {
      term.put(x, box.y + row, "│", "faint");
    }
    print(term, box.x + 1, box.y + line, "─".repeat(box.width - 2), "faint");
    term.put(x, box.y + line, "┴", "faint");
  }

  return {
    acceptsTab: true,
    onAction(action) {
      if (action.type === "cancel" || action.type === "openHelp") {
        if (tab === "memo") {
          panel?.noteReading();
        }
        stack.pop();
        return;
      }
      if (action.type === "switchPanel") {
        open(tabs[(tabs.indexOf(tab) + (action.back ? tabs.length - 1 : 1)) % tabs.length]!);
        return;
      }
      if (action.type === "pointer" && action.kind === "click") {
        const { cell } = action;
        const clicked = tabAreas.find(({ area }) => contains(area, cell));
        if (clicked) {
          open(clicked.tab);
          return;
        }
      }
      if (tab === "memo") {
        panel?.onAction(action);
      }
    },
    render(term) {
      if (term.cols < SMALL.width || term.rows < SMALL.height) {
        tabAreas = [];
        return;
      }
      const { width, height } = sheetSize(term.cols, term.rows);
      const box = centered(term, width, height);
      const footer = box.y + height - 2;
      // The columns move apart, and the whole sheet stays in the middle.
      const spread = Math.floor((width - SMALL.width) / 3);
      const sheet = {
        x: box.x + Math.floor((width - SMALL.width - 2 * spread) / 2),
        y: box.y + 4 + Math.floor((height - SMALL.height) / 3),
      };
      const finish = drawPlate(
        term,
        box,
        text.t(tab === "memo" ? "ui.memo.heading" : "ui.help.title"),
        tab === "memo" ? text.t("ui.memo.form") : "",
      );
      drawTabs(term, box);
      if (tab === "memo" && panel) {
        drawMemoLines(term, box);
        panel.render(term, box);
      } else if (tab === "keys") {
        drawKeySheet(term, sheet, text, source, spread);
      } else {
        drawSignSheet(term, sheet, text, spread);
      }
      print(term, box.x + 3, footer, text.t(`ui.help.foot.${tab}`), "dim");
      printRight(term, box.x + box.width - 4, footer, text.t("ui.help.close"), "faint");
      finish();
    },
  };
}
