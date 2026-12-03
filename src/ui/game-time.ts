import { storyStart } from "../content/calendar";
import type { Translator } from "../i18n";
import { calendarAt } from "../sim/core/calendar";
import type { CalendarStart } from "../sim/core/calendar";

export function formatGameDate(ticks: number, start: CalendarStart = storyStart, seconds = false) {
  const { day, month, year, hour, minute, second } = calendarAt(start, ticks);
  const time = [hour, minute, ...(seconds ? [second] : [])]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  return { day, month, year, time };
}

export function gameDateLabel(
  text: Translator,
  ticks: number,
  start?: CalendarStart,
  full = false,
  seconds = false,
): string {
  const { day, month, year, time } = formatGameDate(ticks, start, seconds);
  return text.t(full ? "ui.calendar.full" : "ui.calendar.short", {
    day,
    year: String(year),
    month: `ui.calendar.month.${month}`,
    time,
  });
}
