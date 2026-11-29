import type { Point } from "../core/geometry";
import { bresenhamLine } from "../core/geometry";
import { cellIndex, isInBounds } from "../core/grid";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry, TileTemplate } from "../templates";

type MapTiles = Pick<DeepReadonly<LocationState>, "width" | "height" | "tiles">;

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

export function hasLineOfSight(
  from: Point,
  to: Point,
  isOpaque: (point: Point) => boolean,
): boolean {
  return !bresenhamLine(from, to).slice(1, -1).some(isOpaque);
}
