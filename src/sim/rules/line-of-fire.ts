import type { Point } from "../core/geometry";
import { bresenhamLine } from "../core/geometry";
import type { EntityId } from "../core/ids";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { tileAt } from "./terrain";
import { explosiveAt } from "./blast";
import { terminalAt } from "../terminal/terminal";

export type ShotImpact =
  | { readonly kind: "cell" | "terrain"; readonly position: Point }
  | { readonly kind: "actor" | "object"; readonly position: Point; readonly target: EntityId };

export interface LineOfFire {
  readonly trajectory: readonly Point[];
  readonly impact: ShotImpact;
}

export function lineOfFire(
  content: ContentRegistry,
  location: DeepReadonly<
    Pick<LocationState, "width" | "height" | "tiles"> & Partial<Pick<LocationState, "entities">>
  >,
  actorAt: (point: Point) => EntityId | undefined,
  from: Point,
  to: Point,
): LineOfFire {
  const trajectory: Point[] = [];
  for (const point of bresenhamLine(from, to).slice(1)) {
    trajectory.push(point);
    if (!tileAt(content, location, point)?.transparent) {
      return { trajectory, impact: { kind: "terrain", position: point } };
    }
    const target = actorAt(point);
    if (target !== undefined) {
      return { trajectory, impact: { kind: "actor", position: point, target } };
    }
    const object =
      location.entities &&
      (explosiveAt(content, location.entities, point) ??
        Object.values(location.entities).find(
          (entity) =>
            entity.position?.x === point.x &&
            entity.position.y === point.y &&
            terminalAt(content, entity)?.durability,
        ));
    if (object) {
      return { trajectory, impact: { kind: "object", position: point, target: object.id } };
    }
  }
  return { trajectory, impact: { kind: "cell", position: { ...to } } };
}
