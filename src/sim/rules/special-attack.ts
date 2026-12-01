import { bresenhamLine, chebyshevDistance } from "../core/geometry";
import type { Point } from "../core/geometry";
import { neighbors } from "../core/grid";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry, SpecialAttack } from "../templates";
import { tileAt } from "./terrain";

export function specialArea(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  from: Point,
  target: Point,
  special: SpecialAttack,
): Point[] {
  const distance = chebyshevDistance(from, target);
  if (distance < 1 || distance > special.range) {
    return [];
  }
  if (special.shape === "adjacent") {
    return neighbors(location, from).filter((point) => tileAt(content, location, point)?.passable);
  }
  const path = bresenhamLine(from, target).slice(1);
  const blocked = path.findIndex((point) => !tileAt(content, location, point)?.passable);
  return blocked === -1 ? path : path.slice(0, blocked);
}
