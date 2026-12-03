import type { Translator } from "../../i18n";
import type { CalendarStart } from "../../sim/core/calendar";
import type { LogEntry } from "../../sim/events/log";
import type { ColorId } from "../terminal";
import { titledFrame } from "../widgets/box";
import { drawLogEntry } from "../widgets/log-entry";
import { shortcut } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

export function createLogScreen(
  stack: ScreenStack,
  text: Translator,
  entries: readonly LogEntry[],
  colorAt: (time: number) => ColorId,
  calendar?: CalendarStart,
): Screen {
  let offsetFromEnd = 0;
  let maxOffset = 0;

  function scroll(lines: number): void {
    offsetFromEnd = Math.max(0, Math.min(maxOffset, offsetFromEnd + lines));
  }

  return {
    onAction(action) {
      if (action.type === "cancel" || action.type === "openLog") {
        stack.pop();
      } else if (action.type === "move" && action.direction === "north") {
        scroll(1);
      } else if (action.type === "move" && action.direction === "south") {
        scroll(-1);
      } else if (action.type === "pointer" && action.kind === "wheel") {
        scroll(-action.delta);
      }
    },
    render(term) {
      if (term.rows < 6 || term.cols < 6) {
        return;
      }
      titledFrame(
        term,
        { x: 0, y: 0, width: term.cols, height: term.rows },
        text.t("ui.log.title"),
      );
      const endX = shortcut(term, 2, term.rows - 2, "↑ ↓", text.t("ui.log.scroll"));
      shortcut(term, endX + 3, term.rows - 2, "Esc", text.t("ui.close"));

      const height = term.rows - 5;
      maxOffset = Math.max(0, entries.length - height);
      scroll(0);
      const end = entries.length - offsetFromEnd;
      const first = Math.max(0, end - height);
      entries.slice(first, end).forEach((entry, row) => {
        drawLogEntry(
          term,
          2,
          3 + row,
          term.cols - 4,
          text,
          entry,
          colorAt(entry.at),
          undefined,
          true,
          calendar,
        );
      });
    },
  };
}
