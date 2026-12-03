import type { DeepReadonly } from "../state/readonly";
import type { Activity, Entity } from "../state/state";
import type { ContentRegistry } from "../templates";
import { scheduledAtTime } from "../world/schedule";

export function activityOf(
  content: ContentRegistry,
  actor: DeepReadonly<Entity>,
  at: number,
): Activity | undefined {
  const memory = actor.brain?.memory;
  if (!actor.actor || memory?.targetId || memory?.noise || (memory?.awakenedUntil ?? 0) > at) {
    return;
  }
  const activity = scheduledAtTime(content, actor, at)?.activity;
  return actor.activity ?? (activity === "sleep" || activity === "wander" ? activity : undefined);
}
