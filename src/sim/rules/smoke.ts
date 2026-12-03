import { bresenhamLine, distanceSquared } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex, cellPoint } from "../core/grid";
import { TICKS_PER_SECOND } from "../core/time";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { activeDevices } from "./devices";
import { distanceMap } from "./pathfinding";
import { tileAt } from "./terrain";

export interface Smoke {
  readonly density: number;
  readonly until: number;
}

export const SMOKE_MAX_DENSITY = 100;
export const SMOKE_DURATION = 60 * TICKS_PER_SECOND;
// Scale the sight budget so half-cell rays and the 2.5 attenuation stay integral.
export const SIGHT_UNITS_PER_CELL = 4 * SMOKE_MAX_DENSITY;
const SMOKE_ATTENUATION = 5;

export function smokeDensity(smoke: Smoke | undefined, at: number): number {
  if (!smoke || at >= smoke.until) {
    return 0;
  }
  const ticksLeft = smoke.until - Math.floor(at / TICKS_PER_SECOND) * TICKS_PER_SECOND;
  return Math.ceil((smoke.density * Math.min(SMOKE_DURATION, ticksLeft)) / SMOKE_DURATION);
}

export function smokeField(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  at: number,
): Uint8Array | undefined {
  const clouds = activeDevices(content, location, at).filter(
    ({ effect }) => effect.kind === "smoke",
  );
  if (!location.smoke && !clouds.length) {
    return undefined;
  }
  const field = new Uint8Array(location.tiles.length);
  for (const [index, smoke] of Object.entries(location.smoke ?? {})) {
    field[Number(index)] = smokeDensity(smoke, at);
  }
  const { width } = location;
  for (const { position, effect, age } of clouds) {
    if (effect.kind !== "smoke") {
      continue;
    }
    const radius = Math.min(effect.radius, 1 + Math.floor(age / effect.growth));
    const fade = Math.min(1, (effect.duration - age) / (effect.duration / 2));
    const spread = distanceMap(
      location,
      position,
      (point) => !!tileAt(content, location, point)?.passable,
      radius,
    );
    for (const [index, steps] of spread) {
      if (distanceSquared(position, cellPoint(index, width)) <= radius * radius) {
        const density = Math.ceil(SMOKE_MAX_DENSITY * fade * (1 - steps / (3 * effect.radius)));
        field[index] = Math.min(SMOKE_MAX_DENSITY, field[index]! + density);
      }
    }
  }
  return field;
}

export function smokeSightCost(
  smoke: Uint8Array | undefined,
  width: number,
  from: Point,
  to: Point,
): number {
  if (!smoke || (from.x === to.x && from.y === to.y)) {
    return 0;
  }
  const ray = bresenhamLine(from, to);
  return ray.reduce((cost, point, i) => {
    const density = smoke[cellIndex(point, width)] ?? 0;
    // The eye and target are in the middle of their cells.
    const halfCells = i === 0 || i === ray.length - 1 ? 1 : 2;
    return cost + density * halfCells * SMOKE_ATTENUATION;
  }, 0);
}

export function clearExpiredSmoke(location: LocationState, at: number): boolean {
  const { smoke } = location;
  if (!smoke) {
    return false;
  }
  let changed = false;
  for (const [index, cloud] of Object.entries(smoke)) {
    if (cloud.until <= at) {
      delete smoke[Number(index)];
      changed = true;
    }
  }
  if (changed && Object.keys(smoke).length === 0) {
    delete location.smoke;
  }
  return changed;
}
