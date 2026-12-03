import type { CalendarStart } from "../sim/core/calendar";
import { TICKS_PER_MINUTE } from "../sim/core/time";
import type { DayCycle, ScheduleEntry, ScheduleId } from "../sim/world/schedule";

export const storyStart = {
  year: 2148,
  month: 7,
  day: 20,
  hour: 3,
  minute: 28,
} as const satisfies CalendarStart;

export const dayCycle = {
  starts: { morning: 6 * 60, day: 10 * 60, evening: 18 * 60, night: 22 * 60 },
} as const satisfies DayCycle;

export const shopHours = { from: 7 * 60, to: 19 * 60 } as const;
export const travelers = { witness: "settlement.witness", lodger: "settlement.lodger" } as const;
const storyMinute = storyStart.hour * 60 + storyStart.minute;
export const witnessAppointment = {
  type: "scheduleAppointment",
  npc: travelers.witness,
  from: (23 * 60 - storyMinute) * TICKS_PER_MINUTE,
  to: (26 * 60 - storyMinute) * TICKS_PER_MINUTE,
  location: "location.wastes",
  place: { zone: "witnessCache" },
} as const;

export const schedules = {
  "schedule.merchant": [
    {
      from: shopHours.from,
      to: shopHours.to - 1,
      place: { zone: "shopCounter" },
      activity: "work",
    },
    {
      from: shopHours.to - 1,
      to: shopHours.from,
      place: { zone: "merchantHome" },
      activity: "sleep",
    },
  ],
  "schedule.guard": [
    { ...shopHours, place: { zone: "shopWatch" }, activity: "guard" },
    { from: shopHours.to, to: shopHours.from, place: { zone: "nightWatch" }, activity: "guard" },
  ],
  "schedule.settler": [
    { from: 6 * 60, to: 22 * 60, place: { zone: "settlerSquare" }, activity: "wander" },
    { from: 22 * 60, to: 6 * 60, place: { zone: "settlerHome" }, activity: "sleep" },
  ],
  "schedule.lodger": [
    { from: 5 * 60, to: 22 * 60, place: { zone: "lodgerWork" }, activity: "work" },
    {
      from: 22 * 60,
      to: 5 * 60,
      location: "location.wastes",
      place: { zone: "lodgerShelter" },
      activity: "sleep",
    },
  ],
} as const satisfies Record<ScheduleId, readonly ScheduleEntry[]>;
