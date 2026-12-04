import type { EntityId } from "../core/ids";
import type { Point } from "../core/geometry";
import { neighbors } from "../core/grid";
import { doorAt, exitAt, tileAt } from "./terrain";
import type { ContentRegistry } from "../templates";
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
    (entity) => entity.actor && entity.health && entity.companion?.leaderId === leaderId,
  );
}

export function roomForCompanion(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  position: Point,
  actorAt: (point: Point) => EntityId | undefined,
): Point[] {
  return neighbors(location, position).filter(
    (point) =>
      tileAt(content, location, point)?.passable &&
      !doorAt(location, point) &&
      !exitAt(location, point) &&
      actorAt(point) === undefined &&
      !Object.values(location.entities).some(
        (entity) =>
          (entity.object || entity.terminal) &&
          entity.position?.x === point.x &&
          entity.position.y === point.y,
      ),
  );
}
