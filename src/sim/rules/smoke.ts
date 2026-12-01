import { bresenhamLine } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex } from "../core/grid";
import { TICKS_PER_SECOND } from "../core/time";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";

export interface Smoke {
  readonly density: number;
  readonly until: number;
}

export const SMOKE_MAX_DENSITY = 100;
export const SMOKE_DURATION = 24 * TICKS_PER_SECOND;
export const SIGHT_UNITS_PER_CELL = 2 * SMOKE_MAX_DENSITY;

export function smokeDensity(smoke: Smoke | undefined, at: number): number {
  if (!smoke || at >= smoke.until) {
    return 0;
  }
  const ticksLeft = smoke.until - Math.floor(at / TICKS_PER_SECOND) * TICKS_PER_SECOND;
  return Math.ceil((smoke.density * Math.min(SMOKE_DURATION, ticksLeft)) / SMOKE_DURATION);
}

export function smokeSightCost(
  { smoke, width }: Pick<DeepReadonly<LocationState>, "smoke" | "width">,
  from: Point,
  to: Point,
  at: number,
): number {
  if (!smoke || (from.x === to.x && from.y === to.y)) {
    return 0;
  }
  const ray = bresenhamLine(from, to);
  return ray.reduce((cost, point, i) => {
    const density = smokeDensity(smoke[cellIndex(point, width)], at);
    // The eye and target are in the middle of their cells.
    const halfCells = i === 0 || i === ray.length - 1 ? 1 : 2;
    return cost + density * halfCells;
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
