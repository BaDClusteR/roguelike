import { CELL_FACES, chebyshevDistance } from "../../core/geometry";
import { cellPoint } from "../../core/grid";
import type { Rng } from "../../core/rng";
import type { IncidentIntent, IncidentOutcome, IncidentPlan, IncidentRoute } from "../incident";
import { incidentMinute } from "../incident";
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
  const economy = history.events.find(
    ({ phase, level }) => phase === "economy" && level === location.id,
  );
  const powerCuts = new Map(
    history.events.flatMap(({ phase, circuit, minute, level }) =>
      phase === "power" && circuit && level === location.id && economy
        ? [[circuit, minute] as const]
        : [],
    ),
  );
  const cuts = new Map(
    Object.entries(doors).flatMap(([cell, door]) => {
      const minute = door.powered && powerCuts.get(door.powered.circuit);
      return minute === undefined ? [] : [[Number(cell), minute] as const];
    }),
  );
  const closed = new Set<number>();
  const alarm = incidentMinute(history, location.id, "alarm");
  const defense = incidentMinute(history, location.id, "defense");
  const evacuation = incidentMinute(history, location.id, "evacuation");
  const byRoom = map.rooms.map((room) => room.cells.filter((cell) => available.has(cell)));
  const roomCell = (room: number) => {
    const candidates = byRoom[room] ?? [];
    return rng.pick(candidates.length ? candidates : approachable);
  };
  const shelters = map.rooms.filter(
    ({ id, doors: access }) =>
      (byRoom[id]?.length ?? 0) >= 6 &&
      graph.sections[id]?.kind === "room" &&
      (access.some((cell) => doors[cell] && !protectedIncidentDoor(doors[cell]!)) ||
        (access.length === 1 && cuts.has(access[0]!))),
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
  const sealed = shelters.filter(({ doors }) => doors.length === 1 && cuts.has(doors[0]!));
  const refuge = (start: number, excluded?: number, reachable?: Uint16Array) => {
    const choices = excluded === undefined && sealed.length && rng.chance(38) ? sealed : shelters;
    const near = choices
      .filter(({ id }) => id !== excluded)
      .flatMap(({ id }) => {
        const cells = byRoom[id]!.filter((cell) => !reachable || reachable[cell] !== UNREACHABLE);
        return cells.length
          ? [{ cells, distance: chebyshevDistance(point(start), point(cells[0]!)) }]
          : [];
      })
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 6);
    return near.length ? rng.pick(rng.pick(near).cells) : start;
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
  const afterCut = open.slice();
  for (const cell of cuts.keys()) {
    afterCut[cell] = 0;
  }
  const escapeDistance = cuts.size ? new Uint16Array(open.length) : worldDistance;
  if (cuts.size) {
    flow(exits, afterCut, escapeDistance);
  }
  function walk(start: number, target: number, mask: Uint8Array, escape = false): number[] {
    const routeDistance = escape ? escapeDistance : distance;
    if (start === target && !escape) {
      return [start];
    }
    if (!escape) {
      flow([target], mask, distance);
    } else if (routeDistance[start] === UNREACHABLE) {
      return [start];
    }
    const path = [start];
    if (routeDistance[start] !== UNREACHABLE) {
      for (let cell = start; routeDistance[cell] !== 0;) {
        cell = cardinalCells(location, cell).find(
          (next) => routeDistance[next] === routeDistance[cell]! - 1,
        )!;
        path.push(cell);
      }
    }
    return path;
  }
  const ends = new Set<number>();
  const routes = staff.map((person): IncidentRoute => {
    const start = starts.get(person.id)!;
    const onGuard = guards.has(person.id);
    const paired = intents.get(person.id);
    const choices: IncidentIntent[] = onGuard
      ? economy
        ? ["hold", "hold", "locker", "hide"]
        : ["hold", "hold", "escape"]
      : economy
        ? ["locker", "hide", "hide", "hold", "hold"]
        : ["escape", "escape", "locker", "hide", "hold"];
    if (guard) {
      choices.push("arm");
    }
    const requested =
      paired?.intent === "escape" && economy && !rng.chance(12) ? "hide" : paired?.intent;
    const intent = person.fate === "left" ? "escape" : (requested ?? rng.pick(choices));
    let target = start;
    if (intent === "escape") {
      target = exits[0]!;
    } else if (paired && paired.intent === intent) {
      target = paired.target;
    } else if (intent === "locker" && person.cabin.level === location.id) {
      target = roomCell(person.cabin.room);
    } else if (intent === "arm" && guard) {
      target = roomCell(guard.id);
    } else if (intent === "hide") {
      target = refuge(start);
    }
    const startAt =
      (onGuard ? defense : alarm) + (economy && intent !== "escape" ? rng.int(0, 6) : 0);
    const minutes = (step: number) =>
      Math.min(economy ? economy.minute - 2 : Infinity, startAt + Math.floor(step / 9));
    let path = walk(start, target, open, intent === "escape");
    if (intent === "escape" && path.length === 1 && !exits.includes(start)) {
      flow(exits, open, escapeDistance);
      path = walk(start, target, open, true);
      flow(exits, afterCut, escapeDistance);
    }
    let goal = target;
    const events: IncidentRoute["events"][number][] = [];
    const blocked =
      economy && intent !== "escape"
        ? path.findIndex(
            (cell, index) => index > 0 && (cuts.get(cell) ?? Infinity) <= minutes(index),
          )
        : -1;
    if (blocked > 0) {
      const cell = path[blocked]!;
      const last = path[blocked - 1]!;
      events.push({ kind: "reroute", cell, minute: minutes(blocked) });
      flow([last], afterCut, distance);
      goal = refuge(last, graph.byCell[target], distance);
      path = [...path.slice(0, blocked), ...walk(last, goal, afterCut).slice(1)];
    }
    const complete = path.at(-1)!;
    const reachesPartner = intent === "help" && rng.chance(66);
    let outcome: IncidentOutcome =
      person.fate === "left"
        ? "escaped"
        : person.fate === "wanders"
          ? "turned"
          : (intent === "hide" || blocked > 0 || (paired?.shelter && reachesPartner)) &&
              complete === goal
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
    let endIndex = Math.max(stop, blocked - 1);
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
      if (graph.byCell[end] === graph.byCell[goal]) {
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
    let at =
      outcome === "escaped"
        ? Math.min(evacuation, alarm + 2 + Math.floor(walked.length / 9))
        : minutes(walked.length) + rng.int(3, 8);
    if (economy && outcome === "shelter") {
      const doors = map.rooms[graph.byCell[end]!]?.doors ?? [];
      const door = doors.length === 1 ? doors[0] : undefined;
      const cut = door === undefined ? undefined : cuts.get(door);
      if (door !== undefined && cut !== undefined && minutes(endIndex) < cut) {
        events.push({ kind: "trapped", cell: door, minute: cut });
        closed.add(door);
        at = Math.max(at, cut + rng.int(3, 7));
      }
    }
    if (economy) {
      at = Math.min(at, economy.minute - 1);
    }
    const recordEvidence = (from: number, to: number) => {
      const traces = walked
        .slice(from, to)
        .map((cell, index) => ({ cell, step: from + index }))
        .filter(({ cell }) => available.has(cell));
      if (traces.length && (outcome !== "escaped" || rng.chance(18))) {
        const { cell, step } = traces[Math.floor((traces.length * rng.int(30, 76)) / 100)]!;
        events.push({ kind: "wound", cell, minute: Math.min(at - 1, minutes(step)) });
      }
      if (traces.length && rng.chance(34)) {
        const { cell, step } = rng.pick(traces);
        events.push({ kind: "loss", cell, minute: Math.min(at - 1, minutes(step)) });
      }
    };
    if (blocked > 0) {
      recordEvidence(0, blocked - 1);
    }
    recordEvidence(Math.max(0, blocked - 1), -1);
    events.sort((a, b) => a.minute - b.minute);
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
