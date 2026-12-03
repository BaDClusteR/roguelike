import { TICKS_PER_SECOND } from "./time";

export interface CalendarStart {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

const DAYS_PER_CYCLE = 146097;
const SECONDS_PER_DAY = 86400;

export function daysInMonth(year: number, month: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

export function calendarAt(start: CalendarStart, ticks: number) {
  const seconds = (start.hour * 60 + start.minute) * 60 + Math.floor(ticks / TICKS_PER_SECOND);
  const elapsedDays = Math.floor(seconds / SECONDS_PER_DAY);
  let year = start.year + 400 * Math.floor(elapsedDays / DAYS_PER_CYCLE);
  let month = start.month;
  let day = start.day - 1 + (elapsedDays % DAYS_PER_CYCLE);
  while (day >= daysInMonth(year, month)) {
    day -= daysInMonth(year, month);
    month += 1;
    if (month > 12) {
      year += 1;
      month = 1;
    }
  }
  const today = seconds % SECONDS_PER_DAY;
  return {
    year,
    month,
    day: day + 1,
    hour: Math.floor(today / 3600),
    minute: Math.floor(today / 60) % 60,
    second: today % 60,
  };
}
