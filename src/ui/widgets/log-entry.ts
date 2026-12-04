import type { Translator } from "../../i18n";
import type { LogEntry } from "../../sim/events/log";
import type { ColorId, Terminal } from "../terminal";
import type { CalendarStart } from "../../sim/core/calendar";
import { formatGameDate } from "../game-time";
import { drawTextParts } from "./text";

export function drawLogEntry(
  term: Terminal,
  x: number,
  y: number,
  width: number,
  text: Translator,
  entry: LogEntry,
  color: ColorId,
  bg?: ColorId,
  timestamp = false,
  calendar?: CalendarStart,
): void {
  const parts = text.parts(entry.key, entry.params);
  const segments = timestamp
    ? [
        {
          text: text.t("ui.log.timestamp", { time: formatGameDate(entry.at, calendar, true).time }),
        },
        ...parts,
      ]
    : parts;
  drawTextParts(term, x, y, width, segments, color, bg);
}
