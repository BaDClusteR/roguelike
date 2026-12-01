import type { CalendarStart } from "../sim/quests/types";
import { TICKS_PER_SECOND } from "../sim/core/time";

export function formatGameTime(ticks: number, includeSeconds = false): string {
  const seconds = Math.floor(ticks / TICKS_PER_SECOND);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const parts = includeSeconds ? [hours, minutes, seconds % 60] : [hours, minutes];
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}

export function formatGameDate(ticks: number, start: CalendarStart = { day: 1, minute: 0 }) {
  const minutes = start.minute + Math.floor(ticks / (60 * TICKS_PER_SECOND));
  return {
    day: start.day + Math.floor(minutes / 1440),
    time: formatGameTime((minutes % 1440) * 60 * TICKS_PER_SECOND),
  };
}
