import type { Point } from "../core/geometry";
import type { Rng } from "../core/rng";
import { TICKS_PER_SECOND } from "../core/time";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { effectiveStats, maximumHealth } from "./combat";
import { corpseAt } from "./corpses";
import { psiMaximum } from "./psi";
import { tileAt } from "./terrain";

/** A bed or a couch: one lies down on it, standing on its cell. */
export function bedAt(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  point: Point,
): boolean {
  return (
    !!tileAt(content, location, point)?.bed ||
    Object.values(location.entities).some(
      ({ object, position }) =>
        object &&
        content.objects?.[object]?.bed &&
        position?.x === point.x &&
        position.y === point.y,
    )
  );
}

/** Whether somebody already lies here and will not get up. */
export function bodyAt(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  point: Point,
): boolean {
  const corpse = content.traces?.materials.corpse;
  return (
    !!corpseAt(location, point) ||
    Object.values(location.entities).some(
      ({ object, position }) =>
        !!corpse && object === corpse && position?.x === point.x && position.y === point.y,
    )
  );
}

export function canSleepAt(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  point: Point,
): boolean {
  return bedAt(content, location, point) && !bodyAt(content, location, point);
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
