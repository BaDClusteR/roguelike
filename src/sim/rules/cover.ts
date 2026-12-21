import type { Point } from "../core/geometry";
import { bresenhamLine, chebyshevDistance } from "../core/geometry";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { tileAt } from "./terrain";

/** How much a piece of furniture takes off the chance of a clean hit, in percent. */
export const COVER_PENALTY = 25;

type Ground = DeepReadonly<Pick<LocationState, "width" | "height" | "tiles">>;

/** "full": the shooter does not see the cell at all; "partial": something stands in the way. */
export interface Cover {
  readonly kind: "full" | "partial" | "none";
  readonly by?: Point;
}

/**
 * Cover belongs to a pair of a cell and a direction: a table helps when it stands next to the
 * cell and no more than 45° off the line to the shooter. A shooter at the same table fires over it.
 */
export function partialCover(
  content: ContentRegistry,
  location: Ground,
  shooter: Point,
  cell: Point,
): Point | undefined {
  const ex = shooter.x - cell.x;
  const ey = shooter.y - cell.y;
  if (chebyshevDistance(shooter, cell) <= 1) {
    return;
  }
  let best: { point: Point; match: number } | undefined;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const dot = ex * dx + ey * dy;
      const size = dx * dx + dy * dy;
      // cos² of the angle is at least one half. Whole numbers only: the result decides a fight.
      if (dot <= 0 || 2 * dot * dot < (ex * ex + ey * ey) * size) {
        continue;
      }
      const point = { x: cell.x + dx, y: cell.y + dy };
      const match = (dot * dot * 2) / size;
      if (
        tileAt(content, location, point)?.cover &&
        chebyshevDistance(shooter, point) > 1 &&
        (!best || match > best.match)
      ) {
        best = { point, match };
      }
    }
  }
  return best?.point;
}

export function coverFrom(
  content: ContentRegistry,
  location: Ground,
  shooter: Point,
  cell: Point,
): Cover {
  const wall = bresenhamLine(shooter, cell)
    .slice(1, -1)
    .find((point) => !tileAt(content, location, point)?.transparent);
  if (wall) {
    return { kind: "full", by: wall };
  }
  const by = partialCover(content, location, shooter, cell);
  return by ? { kind: "partial", by } : { kind: "none" };
}
