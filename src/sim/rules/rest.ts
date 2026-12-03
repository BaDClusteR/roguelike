import type { Point } from "../core/geometry";
import type { Rng } from "../core/rng";
import { TICKS_PER_SECOND } from "../core/time";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { effectiveStats, maximumHealth } from "./combat";
import { psiMaximum } from "./psi";

export function bedAt(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  point: Point,
): boolean {
  return Object.values(location.entities).some(
    ({ object, position }) =>
      object && content.objects?.[object]?.bed && position?.x === point.x && position.y === point.y,
  );
}

export function sleepDuration(rng: Rng): number {
  return ((6 + rng.int(0, 2)) * 3600 + rng.int(0, 55) * 60 + rng.int(0, 55)) * TICKS_PER_SECOND;
}

export function recovered(content: ContentRegistry, entity: DeepReadonly<Entity>): boolean {
  return (
    (!entity.health || entity.health.hp >= (maximumHealth(content, entity) ?? entity.health.hp)) &&
    (!entity.psi || entity.psi.points >= psiMaximum(effectiveStats(content, entity).intelligence))
  );
}
