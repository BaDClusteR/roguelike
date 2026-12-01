import type { Translator } from "../../i18n";
import type { LogEntry } from "../../sim/events/log";
import type { Rect } from "../widgets/box";
import { centered, contains, highlightRow, titledFrame } from "../widgets/box";
import { drawLogEntry } from "../widgets/log-entry";
import { print, shortcut } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

export function createDeathScreen(
  stack: ScreenStack,
  text: Translator,
  log: readonly LogEntry[],
  load?: () => void,
): Screen {
  let button: Rect | undefined;
  return {
    onAction(action) {
      if (
        action.type === "confirm" ||
        action.type === "cancel" ||
        (action.type === "pointer" &&
          action.kind === "click" &&
          button &&
          contains(button, action.cell))
      ) {
        if (load && action.type !== "cancel") {
          load();
        } else {
          stack.pop();
        }
      }
    },
    render(term) {
      if (term.cols < 56 || term.rows < 10) {
        button = undefined;
        return;
      }
      const box = centered(term, 56, 10);
      const title = text.t("ui.death.title");
      titledFrame(term, box, title);
      print(
        term,
        box.x + Math.floor((box.width - [...title].length) / 2),
        box.y + 1,
        title,
        "danger",
      );
      log
        .filter((entry) => entry.key !== "log.playerDied")
        .slice(-2)
        .forEach((entry, row) => {
          drawLogEntry(term, box.x + 2, box.y + 3 + row, box.width - 4, text, entry, "text");
        });
      const label = text.t(load ? "ui.menu.load" : "ui.death.back");
      const width = [...label].length + 3;
      const x = box.x + Math.floor((box.width - width) / 2);
      button = { x, y: box.y + 6, width, height: 1 };
      highlightRow(term, button.x, button.y, width);
      print(term, button.x + 2, button.y, label, "hero", "selection");
      shortcut(term, box.x + 2, box.y + 8, load ? "Esc" : "Enter / Esc", text.t("ui.death.back"));
    },
  };
}
