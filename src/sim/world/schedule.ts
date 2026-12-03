import type { Point } from "../core/geometry";
import { cellIndex, cellPoint } from "../core/grid";
import type { LocationId } from "../core/ids";
import { TICKS_PER_MINUTE } from "../core/time";
import { tileAt } from "../rules/terrain";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { GameEvent } from "../events/event";

export const MINUTES_PER_DAY = 24 * 60;
export const dayPeriods = ["morning", "day", "evening", "night"] as const;
export type DayPeriod = (typeof dayPeriods)[number];
export type ScheduleId = `schedule.${string}`;

export interface DailyInterval {
  readonly from: number;
  readonly to: number;
}

export type SchedulePlace = { readonly zone: string } | { readonly tag: string };

export interface ScheduleEntry extends DailyInterval {
  readonly location?: LocationId;
  readonly place: SchedulePlace;
  readonly activity: "work" | "guard" | "sleep" | "wander";
}

export interface Appointment {
  readonly from: number;
  readonly to: number;
  readonly location: LocationId;
  readonly place: SchedulePlace;
}

export interface DayCycle {
  readonly starts: Readonly<Record<DayPeriod, number>>;
}

export function minuteOfDay(content: ContentRegistry, at: number): number {
  const start = content.calendar;
  return (
    ((start?.hour ?? 0) * 60 + (start?.minute ?? 0) + Math.floor(at / TICKS_PER_MINUTE)) %
    MINUTES_PER_DAY
  );
}

export function inDailyInterval(minute: number, { from, to }: DailyInterval): boolean {
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

export function dayPeriod(content: ContentRegistry, at: number): DayPeriod {
  const start = content.dayCycle?.starts;
  if (!start) {
    return "day";
  }
  const minute = minuteOfDay(content, at);
  return dayPeriods.reduce((best, period) => {
    const age = (minute - start[period] + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    const previous = (minute - start[best] + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    return age < previous ? period : best;
  });
}

export function scheduledAtTime(
  content: ContentRegistry,
  actor: DeepReadonly<Pick<Entity, "schedule">>,
  at: number,
): ScheduleEntry | undefined {
  const minute = minuteOfDay(content, at);
  return actor.schedule
    ? content.schedules?.[actor.schedule]?.find((entry) => inDailyInterval(minute, entry))
    : undefined;
}

export function scheduleCells(
  location: DeepReadonly<LocationState>,
  { place }: { readonly place: SchedulePlace },
): Point[] {
  if ("zone" in place) {
    const zone = location.zones?.[place.zone];
    return zone
      ? Array.from({ length: zone.width * zone.height }, (_, index) => ({
          x: zone.x + (index % zone.width),
          y: zone.y + Math.floor(index / zone.width),
        }))
      : [];
  }
  const entity = Object.values(location.entities).find(({ tag }) => tag === place.tag);
  if (entity?.position) {
    return [entity.position];
  }
  const door = Object.entries(location.doors ?? {}).find(([, { tag }]) => tag === place.tag);
  return door ? [cellPoint(Number(door[0]), location.width)] : [];
}

export function placeScheduledActors(
  location: LocationState,
  content: ContentRegistry,
  at: number,
  reserve?: Point,
): boolean {
  const occupied = new Set(
    Object.values(location.entities).flatMap(({ actor, position }) =>
      actor && position ? [cellIndex(position, location.width)] : [],
    ),
  );
  if (reserve) {
    occupied.add(cellIndex(reserve, location.width));
  }
  let changed = false;
  for (const entity of Object.values(location.entities)) {
    const entry = entity.actor && scheduledAtTime(content, entity, at);
    const from = entity.position;
    const target = entity.brain?.memory.targetId;
    if (
      !entry ||
      !from ||
      (entry.location !== undefined && entry.location !== location.id) ||
      entity.combat?.preparation ||
      entity.combat?.morale ||
      (target !== undefined && location.entities[target])
    ) {
      continue;
    }
    const cells = scheduleCells(location, entry);
    if (cells.some(({ x, y }) => x === from.x && y === from.y)) {
      continue;
    }
    const destination = cells.find(
      (point) =>
        !occupied.has(cellIndex(point, location.width)) &&
        tileAt(content, location, point)?.passable,
    );
    if (destination) {
      occupied.delete(cellIndex(from, location.width));
      occupied.add(cellIndex(destination, location.width));
      entity.position = { ...destination };
      changed = true;
    }
  }
  return changed;
}

export function applyBusinessHours(
  location: LocationState,
  content: ContentRegistry,
  at: number,
  arrival?: Point,
): GameEvent[] {
  const minute = minuteOfDay(content, at);
  const events: GameEvent[] = [];
  for (const [index, door] of Object.entries(location.doors ?? {})) {
    if (!door.hours) {
      continue;
    }
    const open = inDailyInterval(minute, door.hours);
    if (door.duringHours === open) {
      continue;
    }
    const position = cellPoint(Number(index), location.width);
    if (
      !open &&
      ((arrival?.x === position.x && arrival.y === position.y) ||
        Object.values(location.entities).some(
          (entity) =>
            entity.actor && entity.position?.x === position.x && entity.position.y === position.y,
        ))
    ) {
      continue;
    }
    door.duringHours = open;
    if (open) {
      delete door.locked;
    } else {
      door.locked = true;
    }
    if (door.open !== open) {
      door.open = open;
      location.tiles[Number(index)] = open ? door.openTile : door.closedTile;
      events.push({ type: open ? "doorOpened" : "doorClosed", actor: 0, at, position });
    }
  }
  return events;
}
