import { isScriptKey } from "../script/types";
import type { ContentRegistry } from "../templates";
import { dayPeriods, inDailyInterval, MINUTES_PER_DAY } from "./schedule";
import type { DailyInterval } from "./schedule";

export const validMinute = (value: number) =>
  Number.isInteger(value) && value >= 0 && value < MINUTES_PER_DAY;

export function validHours(hours: DailyInterval): boolean {
  return validMinute(hours.from) && validMinute(hours.to) && hours.from !== hours.to;
}

export function validateSchedules(content: ContentRegistry): void {
  const cycle = content.dayCycle;
  if (
    cycle &&
    (!dayPeriods.every((period) => validMinute(cycle.starts[period])) ||
      new Set(dayPeriods.map((period) => cycle.starts[period])).size !== dayPeriods.length)
  ) {
    throw new RangeError("Invalid periods of the day.");
  }
  for (const [id, entries] of Object.entries(content.schedules ?? {})) {
    if (
      !id.startsWith("schedule.") ||
      !isScriptKey(id) ||
      !entries?.length ||
      entries.some(
        (entry) =>
          !validHours(entry) ||
          (entry.location !== undefined && !isScriptKey(entry.location)) ||
          !isScriptKey("zone" in entry.place ? entry.place.zone : entry.place.tag),
      )
    ) {
      throw new RangeError(`Invalid schedule ${id}.`);
    }
    const covered = new Uint8Array(MINUTES_PER_DAY);
    for (const entry of entries) {
      for (
        let minute = entry.from;
        inDailyInterval(minute, entry);
        minute = (minute + 1) % MINUTES_PER_DAY
      ) {
        if (covered[minute]) {
          throw new RangeError(`Overlapping shifts in ${id}.`);
        }
        covered[minute] = 1;
      }
    }
  }
}
