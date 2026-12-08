import type { Entity } from "../../state/state";
import { daysInMonth } from "../../core/calendar";
import type { CalendarStart } from "../../core/calendar";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import type { ContentRegistry } from "../../templates";
import type { IncidentPlan } from "../incident";
import type { StaffJob, StaffMember } from "../traces";
import type { GenerationTheme } from "./dungeon";

export function planIncident(
  content: ContentRegistry,
  seed: string,
  staff: readonly StaffMember[],
  jobs: readonly StaffJob[],
  levels: readonly {
    id: string;
    amenities?: GenerationTheme["laboratoryAmenities"];
    entities: Record<number, Entity>;
  }[],
): IncidentPlan | undefined {
  const rules = content.traces?.incident;
  const floors = levels.filter(({ amenities }) => amenities?.shift?.narrative);
  if (!rules || !floors.length) {
    return;
  }
  const rng = new Rng(createRngState(deriveSeed(seed, "chronology")));
  const year = (content.calendar?.year ?? 2148) - rng.int(1, 3);
  const month = rng.int(1, 12);
  const start: CalendarStart = {
    year,
    month,
    day: rng.int(3, daysInMonth(year, month) - 1),
    hour: rng.int(7, 18),
    minute: rng.pick([0, 10, 20, 30]),
  };
  const scenario = rng.chance(50) ? "breach" : "service";
  const entry = floors[0]!.id;
  const switches = floors.flatMap(({ id, entities }) =>
    Object.values(entities).flatMap(({ controls }) =>
      controls && controls.circuit !== "main" ? [{ level: id, circuit: controls.circuit }] : [],
    ),
  );
  const cuts = rng.shuffle(switches).slice(0, 2);
  const events: IncidentPlan["events"] = [
    { phase: "intrusion", minute: 0, level: entry },
    { phase: "alarm", minute: rng.int(1, 3), level: entry },
    { phase: "defense", minute: rng.int(4, 6), level: entry },
    ...cuts.map((cut, index) => ({
      ...cut,
      phase: "power" as const,
      minute: rng.int(8, 10) + index * 4,
    })),
    { phase: "evacuation", minute: rng.int(19, 24), level: entry },
    { phase: "signal", minute: rng.int(26, 34), level: entry },
  ];
  const pairs: IncidentPlan["pairs"][number][] = [];
  const people: Record<string, IncidentPlan["people"][string]> = {};
  const gender = (person: StaffMember) =>
    content.traces?.shiftNames?.findIndex(({ first }) => first.includes(person.name)) ?? -1;
  for (const floor of floors) {
    const shift = floor.amenities!.shift!;
    const local = staff.filter(
      (person) => person.work.level === floor.id && jobs[Number(person.job)]?.count === 0,
    );
    const title = (person: StaffMember) => jobs[Number(person.job)]!.title;
    const group = (person: StaffMember) =>
      shift.guardJobs.includes(title(person))
        ? "guard"
        : shift.support?.jobs.includes(title(person))
          ? "support"
          : "research";
    for (const person of local) {
      const pool = rules.patronymics[gender(person)];
      if (pool?.length) {
        people[person.id] = { patronymic: rng.pick(pool) };
      }
    }
    const available = rng.shuffle(local);
    while (available.length > 1) {
      const first = available.pop()!;
      if (!rng.chance(72)) {
        continue;
      }
      const peers = available.filter((person) => group(person) === group(first));
      const second = rng.pick(peers.length && rng.chance(82) ? peers : available);
      available.splice(available.indexOf(second), 1);
      const rank = (person: StaffMember) => jobs[Number(person.job)]!.rank ?? 0;
      const supervisor = group(first) === group(second) && rank(first) !== rank(second);
      const relation =
        supervisor && rng.chance(42) ? "supervision" : rng.chance(44) ? "friends" : "colleagues";
      const [a, b] =
        relation === "supervision" && rank(first) < rank(second)
          ? [second, first]
          : [first, second];
      const candidates = rules.everyday.filter(
        (topic) =>
          (!topic.relations || topic.relations.includes(relation)) &&
          (!topic.private || (gender(a) !== gender(b) && rng.chance(18))),
      );
      const emergency = rules.emergency.filter(({ id }) => id !== "hide" || b.fate !== "left");
      pairs.push({
        first: a.id,
        second: b.id,
        relation,
        ...(candidates.length && rng.chance(72) && { everyday: rng.pick(candidates).id }),
        emergency: rng.pick(emergency).id,
      });
    }
  }
  return { start, scenario, events, people, pairs };
}
