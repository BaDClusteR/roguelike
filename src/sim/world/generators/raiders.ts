import { calendarAt, daysInMonth } from "../../core/calendar";
import type { CalendarStart } from "../../core/calendar";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import { TICKS_PER_SECOND } from "../../core/time";
import { pdaDevice } from "../traces";
import type { TraceDocument } from "../traces";

interface RaiderVisit {
  readonly seed: string;
  readonly level: string;
  readonly index: number;
  readonly date: CalendarStart;
  readonly story: number;
  readonly members: readonly {
    readonly name: string;
    readonly outcome: "escaped" | "died" | "turned";
  }[];
}

export function raiderVisits(
  seed: string,
  disaster: CalendarStart,
  presentYear: number,
  levels: readonly string[],
  names: readonly string[],
): RaiderVisit[] {
  const capacity = Math.min(3, Math.floor((presentYear - 1 - disaster.year) / 5));
  if (capacity <= 0 || levels.length === 0 || names.length < 4) {
    return [];
  }
  const random = new Rng(createRngState(deriveSeed(seed, "raider visits")));
  const available = random.shuffle(names);
  const visits: RaiderVisit[] = [];
  const stories = random.shuffle([0, 1, 2]);
  const count = random.int(0, capacity);
  let year = disaster.year;
  for (let index = 0; index < count && available.length >= 4; index += 1) {
    const later = (count - index - 1) * 5;
    year += random.int(5, Math.min(6, presentYear - 1 - year - later));
    const size = random.int(2, 4);
    const survivors = random.int(0, size - 1);
    visits.push({
      seed,
      index,
      level: random.pick(levels),
      date: { ...disaster, year, day: Math.min(disaster.day, daysInMonth(year, disaster.month)) },
      story: stories[index]!,
      members: Array.from({ length: size }, (_, member) => ({
        name: available.pop()!,
        outcome: member < survivors ? "escaped" : random.chance(31) ? "turned" : "died",
      })),
    });
  }
  return visits;
}

export function raiderPda(visit: RaiderVisit, member: number): TraceDocument {
  const id = `raid.${visit.index}.${member}`;
  const dialog = Array.from({ length: 5 }, (_, line) => {
    const { name } = visit.members[line % visit.members.length]!;
    return {
      id: `raid.${visit.index}.message.${line}`,
      senderKey: name,
      subjectKey: "incident.raiders.channel",
      textKey: `incident.raiders.story.${visit.story}.${line}`,
      date: calendarAt(visit.date, line * 3 * 60 * TICKS_PER_SECOND),
    };
  });
  return {
    id,
    template: "raiderPda",
    dispatches: dialog,
    device: pdaDevice(visit.seed, id, visit.members[member]!.name),
  };
}
