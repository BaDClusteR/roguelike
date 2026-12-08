import { CELL_FACES, chebyshevDistance } from "../../core/geometry";
import { cellPoint } from "../../core/grid";
import type { Rng } from "../../core/rng";
import type { IncidentIntent, IncidentOutcome, IncidentPlan, IncidentRoute } from "../incident";
import type { StaffMember } from "../traces";
import type { IncidentSite } from "./containment";
import { protectedIncidentDoor } from "./containment";
import { containmentFlow, UNREACHABLE } from "./containment-flow";
import { cardinalCells } from "./sections";

export function incidentRoutes(
  history: IncidentPlan,
  staff: readonly StaffMember[],
  guards: ReadonlySet<string>,
  site: Pick<IncidentSite, "location" | "map" | "graph">,
  exits: readonly number[],
  open: Uint8Array,
  cells: readonly number[],
  guardRole: string,
  rng: Rng,
) {
  const { location, map, graph } = site;
  const flow = containmentFlow(location, CELL_FACES);
  const worldDistance = new Uint16Array(open.length);
  flow(exits, open, worldDistance);
  const approachable = cells.filter((cell) => worldDistance[cell] !== UNREACHABLE);
  const available = new Set(approachable);
  const point = (cell: number) => cellPoint(cell, location.width);
  const doors = location.doors ?? {};
  const closed = new Set<number>();
  const alarm = history.events.find(({ phase }) => phase === "alarm")!.minute;
  const defense = history.events.find(({ phase }) => phase === "defense")!.minute;
  const evacuation = history.events.find(({ phase }) => phase === "evacuation")!.minute;
  const byRoom = map.rooms.map((room) => room.cells.filter((cell) => available.has(cell)));
  const roomCell = (room: number) => {
    const candidates = byRoom[room] ?? [];
    return rng.pick(candidates.length ? candidates : approachable);
  };
  const shelters = map.rooms.filter(
    ({ id, doors: access }) =>
      (byRoom[id]?.length ?? 0) >= 6 &&
      graph.sections[id]?.kind === "room" &&
      access.some((cell) => doors[cell] && !protectedIncidentDoor(doors[cell]!)),
  );
  const guard = map.rooms.find(({ role }) => role === guardRole);
  const startingCells = new Set<number>();
  const starts = new Map(
    staff.map((person) => {
      const local = (byRoom[person.work.room] ?? []).filter((cell) => !startingCells.has(cell));
      const start = rng.pick(
        local.length ? local : approachable.filter((cell) => !startingCells.has(cell)),
      );
      startingCells.add(start);
      return [person.id, start];
    }),
  );
  const people = new Map(staff.map((person) => [person.id, person]));
  const intents = new Map<string, { intent: IncidentIntent; target: number; shelter?: true }>();
  const refuge = (start: number) => {
    const near = shelters
      .map((room) => ({
        room,
        distance: chebyshevDistance(point(start), point(byRoom[room.id]![0]!)),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 6);
    return near.length ? roomCell(rng.pick(near).room.id) : start;
  };
  for (const { first, second, emergency } of history.pairs) {
    const a = starts.get(first);
    const b = starts.get(second);
    if (a === undefined || b === undefined) {
      continue;
    }
    if (emergency === "hide") {
      const target = refuge(b);
      intents.set(second, { intent: "hide", target });
      if (people.get(first)?.fate !== "left") {
        const near = cardinalCells(location, target).find(
          (cell) => available.has(cell) && graph.byCell[cell] === graph.byCell[target],
        );
        intents.set(first, { intent: "help", target: near ?? target, shelter: true });
      }
    } else if (emergency === "help" && people.get(second)?.fate !== "left") {
      intents.set(first, { intent: "hold", target: a });
      intents.set(second, { intent: "help", target: a });
    } else if (emergency === "warn") {
      intents.set(second, { intent: "escape", target: exits[0]! });
    }
  }

  const distance = new Uint16Array(open.length);
  const ends = new Set<number>();
  const routes = staff.map((person): IncidentRoute => {
    const start = starts.get(person.id)!;
    const onGuard = guards.has(person.id);
    const paired = intents.get(person.id);
    const choices: IncidentIntent[] = onGuard
      ? ["hold", "hold", "escape"]
      : ["escape", "escape", "locker", "hide", "hold"];
    if (guard) {
      choices.push("arm");
    }
    const intent = person.fate === "left" ? "escape" : (paired?.intent ?? rng.pick(choices));
    let target = start;
    if (intent === "escape") {
      target = exits[0]!;
    } else if (paired) {
      target = paired.target;
    } else if (intent === "locker" && person.cabin.level === location.id) {
      target = roomCell(person.cabin.room);
    } else if (intent === "arm" && guard) {
      target = roomCell(guard.id);
    } else if (intent === "hide") {
      target = refuge(start);
    }
    const routeDistance = intent === "escape" ? worldDistance : distance;
    if (intent !== "escape" && start !== target) {
      flow([target], open, distance);
    }
    const path = [start];
    if ((intent === "escape" || start !== target) && routeDistance[start] !== UNREACHABLE) {
      for (let cell = start; routeDistance[cell] !== 0;) {
        cell = cardinalCells(location, cell).find(
          (next) => routeDistance[next] === routeDistance[cell]! - 1,
        )!;
        path.push(cell);
      }
    }
    const complete = path.at(-1)!;
    const reachesPartner = intent === "help" && rng.chance(66);
    let outcome: IncidentOutcome =
      person.fate === "left"
        ? "escaped"
        : person.fate === "wanders"
          ? "turned"
          : (intent === "hide" || (paired?.shelter && reachesPartner)) && complete === target
            ? "shelter"
            : onGuard && (intent === "arm" || intent === "hold")
              ? "defense"
              : "enRoute";
    const stop =
      outcome === "enRoute" || outcome === "turned"
        ? reachesPartner
          ? path.length - 1
          : Math.floor(((path.length - 1) * rng.int(35, 85)) / 100)
        : path.length - 1;
    let endIndex = stop;
    if (outcome !== "escaped") {
      while (
        endIndex > 0 &&
        (!available.has(path[endIndex]!) ||
          ends.has(path[endIndex]!) ||
          (path[endIndex] !== start && startingCells.has(path[endIndex]!)))
      ) {
        endIndex -= 1;
      }
    }
    const end = path[endIndex]!;
    if (outcome !== "escaped") {
      ends.add(end);
    }
    if (outcome === "shelter") {
      if (graph.byCell[end] === graph.byCell[target]) {
        for (const cell of map.rooms[graph.byCell[end]!]?.doors ?? []) {
          if (doors[cell] && !protectedIncidentDoor(doors[cell]!)) {
            closed.add(cell);
          }
        }
      } else {
        outcome = "enRoute";
      }
    }
    const walked = path.slice(0, endIndex + 1);
    const traces = walked.slice(0, -1).filter((cell) => available.has(cell));
    const wounded =
      traces.length && (outcome !== "escaped" || rng.chance(18))
        ? traces[Math.floor((traces.length * rng.int(30, 76)) / 100)]
        : undefined;
    const lost = traces.length && rng.chance(34) ? rng.pick(traces) : undefined;
    const startAt = onGuard ? defense : alarm;
    const at =
      outcome === "escaped"
        ? Math.min(evacuation, alarm + 2 + Math.floor(walked.length / 9))
        : startAt + rng.int(3, 8) + Math.floor(walked.length / 9);
    const events = (
      [
        ["wound", wounded],
        ["loss", lost],
      ] as const
    )
      .flatMap(([kind, cell]) =>
        cell === undefined ? [] : [{ kind, cell, steps: walked.indexOf(cell) }],
      )
      .sort((a, b) => a.steps - b.steps)
      .map(({ kind, cell, steps }) => ({
        kind,
        cell,
        minute: Math.min(at - 1, startAt + Math.floor(steps / 9)),
      }));
    return {
      staff: person.id,
      intent,
      outcome,
      start,
      target: intent === "escape" ? complete : target,
      end,
      at,
      events,
    };
  });
  return { routes, closed };
}
