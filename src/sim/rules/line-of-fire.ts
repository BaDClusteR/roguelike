import type { Point } from "../core/geometry";
import { bresenhamLine, chebyshevDistance } from "../core/geometry";
import type { EntityId } from "../core/ids";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { tileAt } from "./terrain";
import { partialCover } from "./cover";
import { explosiveAt } from "./blast";
import { terminalAt } from "../terminal/terminal";

export type ShotImpact =
  | { readonly kind: "cell" | "terrain"; readonly position: Point }
  | { readonly kind: "actor" | "object"; readonly position: Point; readonly target: EntityId };

export interface LineOfFire {
  readonly trajectory: readonly Point[];
  readonly impact: ShotImpact;
}

/**
 * A shooter standing at a corner leans out of it: the wall right by the shoulder is no obstacle,
 * when a free cell beside the shooter also touches the next cell of the line. That free cell is
 * returned; orthogonal ones are tried first.
 */
export function leanPast(
  from: Point,
  corner: Point,
  next: Point,
  open: (point: Point) => boolean,
): Point | undefined {
  if (chebyshevDistance(from, corner) !== 1) {
    return;
  }
  const around: Point[] = [];
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx || dy) {
        around.push({ x: from.x + dx, y: from.y + dy });
      }
    }
  }
  around.sort(
    (a, b) =>
      Math.abs(a.x - from.x) +
      Math.abs(a.y - from.y) -
      Math.abs(b.x - from.x) -
      Math.abs(b.y - from.y),
  );
  return around.find(
    (point) =>
      (point.x !== corner.x || point.y !== corner.y) &&
      chebyshevDistance(point, corner) === 1 &&
      chebyshevDistance(point, next) === 1 &&
      open(point),
  );
}

/** Whether a shot from this cell goes past a corner by the shoulder. */
export function leansOut(
  content: ContentRegistry,
  location: DeepReadonly<Pick<LocationState, "width" | "height" | "tiles">>,
  from: Point,
  to: Point,
): boolean {
  const [, corner, next] = bresenhamLine(from, to);
  return (
    !!corner &&
    !!next &&
    !tileAt(content, location, corner)?.transparent &&
    !!leanPast(from, corner, next, (point) => !!tileAt(content, location, point)?.transparent)
  );
}

/**
 * A shooter in cover against the target: behind a piece of furniture on the line, or at a corner
 * leaning out of it. From there the hand is steady and a called shot needs no aim before it.
 */
export function shootsFromCover(
  content: ContentRegistry,
  location: DeepReadonly<Pick<LocationState, "width" | "height" | "tiles">>,
  from: Point,
  to: Point,
): boolean {
  return (
    partialCover(content, location, to, from) !== undefined || leansOut(content, location, from, to)
  );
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
  const leaning = leansOut(content, location, from, to);
  for (const [index, point] of bresenhamLine(from, to).slice(1).entries()) {
    // The corner by the shoulder: the bullet flies past it.
    if (index === 0 && leaning) {
      continue;
    }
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
