import type { Translator, Tone } from "../../i18n";
import type { LogEntry } from "../../sim/events/log";
import type { ColorId, Terminal } from "../terminal";
import type { CalendarStart } from "../../sim/core/calendar";
import { formatGameDate } from "../game-time";
import { print } from "./text";

const toneColors: Readonly<Record<Tone, ColorId>> = {
  hostile: "hostile",
  danger: "danger",
  item: "item",
  psi: "psi",
  tech: "tech",
  warn: "warn",
};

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
  const end = x + width;
  for (const part of segments) {
    print(term, x, y, part.text, part.tone ? toneColors[part.tone] : color, bg, end - x);
    x += [...part.text].length;
    if (x >= end) {
      break;
    }
  }
}
