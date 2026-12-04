import type { DeepReadonly } from "../state/readonly";
import { distanceSquared } from "../core/geometry";
import type { Activity, Entity, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { scheduleCells, scheduledAtTime } from "../world/schedule";

export function activityOf(
  content: ContentRegistry,
  actor: DeepReadonly<Entity>,
  at: number,
  location: DeepReadonly<LocationState>,
): Activity | undefined {
  const memory = actor.brain?.memory;
  if (!actor.actor || memory?.targetId || memory?.noise || (memory?.awakenedUntil ?? 0) > at) {
    return;
  }
  if (actor.activity) {
    return actor.activity;
  }
  const entry = scheduledAtTime(content, actor, at);
  if (!entry || (entry.location !== undefined && entry.location !== location.id)) {
    return;
  }
  const position = actor.position;
  if (
    entry.activity === "sleep" &&
    position &&
    scheduleCells(location, entry).some((cell) => distanceSquared(cell, position) === 0)
  ) {
    return "sleep";
  }
  return entry.activity === "wander" ? "wander" : undefined;
}
