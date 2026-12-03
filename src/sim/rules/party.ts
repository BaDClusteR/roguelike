import type { EntityId } from "../core/ids";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, LocationState } from "../state/state";

export function leaderOf(
  entity: Pick<Entity, "id"> & { readonly companion?: { readonly leaderId: EntityId } },
): EntityId {
  return entity.companion?.leaderId ?? entity.id;
}

export function sameParty(
  a: Parameters<typeof leaderOf>[0],
  b: Parameters<typeof leaderOf>[0],
): boolean {
  return a.id !== b.id && leaderOf(a) === leaderOf(b);
}

export function companionsOf(location: DeepReadonly<LocationState>, leaderId: EntityId) {
  return Object.values(location.entities).filter(
    (entity) =>
      entity.actor && entity.health && entity.position && entity.companion?.leaderId === leaderId,
  );
}
