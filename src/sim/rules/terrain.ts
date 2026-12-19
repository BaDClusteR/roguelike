import type { Point } from "../core/geometry";
import { bresenhamLine } from "../core/geometry";
import { cellIndex, isInBounds } from "../core/grid";
import type { ObjectId } from "../script/types";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry, TileTemplate } from "../templates";

type MapTiles = Pick<DeepReadonly<LocationState>, "width" | "height" | "tiles">;

export function doorAt(location: DeepReadonly<LocationState>, point: Point) {
  return isInBounds(location, point)
    ? location.doors?.[cellIndex(point, location.width)]
    : undefined;
}

export function exitAt(location: DeepReadonly<LocationState>, point: Point) {
  return isInBounds(location, point)
    ? location.exits?.[cellIndex(point, location.width)]
    : undefined;
}

export function tileAt(
  content: ContentRegistry,
  location: MapTiles,
  point: Point,
): TileTemplate | undefined {
  if (isInBounds(location, point)) {
    const tile = location.tiles[cellIndex(point, location.width)];
    if (tile !== undefined) {
      return content.tiles[tile];
    }
  }
}

/** A thing that takes its whole cell: it is walked around, pushed or opened, but not stepped on. */
export function standsInWay(
  content: ContentRegistry | undefined,
  object: ObjectId | undefined,
): boolean {
  const template = object && content?.objects?.[object];
  return !!template && (!!template.solid || template.pushStrength !== undefined);
}

/** Whether a thing that cannot be moved aside takes the cell. */
export function solidAt(
  content: ContentRegistry,
  { entities }: DeepReadonly<Pick<LocationState, "entities">>,
  point: Point,
): boolean {
  return Object.values(entities).some(
    ({ object, position }) =>
      object !== undefined &&
      position?.x === point.x &&
      position.y === point.y &&
      !!content.objects?.[object]?.solid,
  );
}

/** The ground is walkable, and no furniture stands on it. Doors and actors are not looked at. */
export function canStandAt(
  content: ContentRegistry,
  location: DeepReadonly<Pick<LocationState, "width" | "height" | "tiles" | "entities">>,
  point: Point,
): boolean {
  return !!tileAt(content, location, point)?.passable && !solidAt(content, location, point);
}

export function hasLineOfSight(
  from: Point,
  to: Point,
  isOpaque: (point: Point) => boolean,
): boolean {
  return !bresenhamLine(from, to).slice(1, -1).some(isOpaque);
}
