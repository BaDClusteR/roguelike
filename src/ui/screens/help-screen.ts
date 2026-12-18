import type { Translator } from "../../i18n";
import { bindings } from "../input/bindings";
import type { Memo } from "../memo";
import { centered, contains, titledFrame } from "../widgets/box";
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

const WIDTH = 80;
const HEIGHT = 25;
const FOOTER = HEIGHT - 2;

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
    print(term, box.x, box.y + 2, `├${"─".repeat(box.width - 2)}┤`, "faint");
  }

  function drawMemoLines(term: Parameters<Screen["render"]>[0], box: Rect): void {
    const x = box.x + MEMO_SEAM;
    term.put(x, box.y + 2, "┬", "faint");
    for (let row = 3; row < FOOTER - 1; row += 1) {
      term.put(x, box.y + row, "│", "faint");
    }
    print(term, box.x, box.y + FOOTER - 1, `├${"─".repeat(box.width - 2)}┤`, "faint");
    term.put(x, box.y + FOOTER - 1, "┴", "faint");
  }

  return {
    acceptsTab: true,
    onAction(action) {
      if (action.type === "cancel" || action.type === "openHelp") {
        stack.pop();
        return;
      }
      if (action.type === "switchPanel") {
        open(tabs[(tabs.indexOf(tab) + 1) % tabs.length]!);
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
      if (term.cols < WIDTH || term.rows < HEIGHT) {
        tabAreas = [];
        return;
      }
      const box = centered(term, WIDTH, HEIGHT);
      titledFrame(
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
        drawKeySheet(term, { x: box.x, y: box.y + 4 }, text, source);
      } else {
        drawSignSheet(term, { x: box.x, y: box.y + 4 }, text);
      }
      print(term, box.x + 3, box.y + FOOTER, text.t(`ui.help.foot.${tab}`), "dim");
      printRight(term, box.x + box.width - 4, box.y + FOOTER, text.t("ui.help.close"), "faint");
    },
  };
}
