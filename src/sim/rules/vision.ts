import { distanceSquared } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../core/grid";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { sightRadius } from "./wounds";
import type { Entity } from "../state/state";
import { fieldOfView } from "./field-of-view";
import { SIGHT_UNITS_PER_CELL, smokeField, smokeSightCost } from "./smoke";
import { isLitFor, lightField } from "./light";
import type { Weather } from "../world/weather";
import { weatherSight } from "../world/weather";

export function locationVision(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  origin: Point,
  radius: number,
  at: number,
) {
  const { width } = location;
  const geometry = fieldOfView(
    location,
    origin,
    radius,
    (i) => content.tiles[location.tiles[i] ?? -1]?.transparent !== true,
  );
  const visible = new Uint8Array(geometry.length);
  const smoke = smokeField(content, location, at);
  const costs = smoke && new Uint32Array(geometry.length);
  for (let index = 0; index < geometry.length; index += 1) {
    if (geometry[index] !== 1) {
      continue;
    }
    const point = cellPoint(index, width);
    const squared = distanceSquared(origin, point);
    if (squared > radius * radius) {
      continue;
    }
    const cost = smokeSightCost(smoke, width, origin, point);
    if (costs) {
      costs[index] = cost;
    }
    const remaining = radius * SIGHT_UNITS_PER_CELL - cost;
    if (remaining >= 0 && squared * SIGHT_UNITS_PER_CELL ** 2 <= remaining ** 2) {
      visible[index] = 1;
    }
  }
  return {
    visible,
    hasLineOfSight: (point: Point) =>
      isInBounds(location, point) && geometry[cellIndex(point, width)] === 1,
    canSee: (point: Point) => isInBounds(location, point) && visible[cellIndex(point, width)] === 1,
    distanceAt: (point: Point) =>
      Math.sqrt(distanceSquared(origin, point)) +
      (costs?.[cellIndex(point, width)] ?? 0) / SIGHT_UNITS_PER_CELL,
  };
}

export function seesCombatTarget(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  actor: DeepReadonly<Entity>,
  target: Point,
  at: number,
  fullbright = false,
  weather?: Weather,
): boolean {
  const from = actor.position;
  const radius = weatherSight(content, sightRadius(content, actor), weather);
  return (
    !!from &&
    distanceSquared(from, target) <= radius * radius &&
    locationVision(content, location, from, radius, at).canSee(target) &&
    isLitFor(
      content,
      location,
      lightField(content, location, at, undefined, undefined, weather),
      actor,
      target,
      fullbright,
    )
  );
}
