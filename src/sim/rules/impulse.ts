import { bresenhamLine } from "../core/geometry";
import type { Point } from "../core/geometry";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { tileAt } from "./terrain";

export function impulseResistance(mass: number): number {
  return 8 + Math.ceil(mass / 6000);
}

export function impulsePath(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  from: Point,
  direction: Point,
  force: number,
  resistance: number,
  {
    bounce = false,
    maximumSteps = Infinity,
    occupied,
  }: {
    readonly bounce?: boolean;
    readonly maximumSteps?: number;
    readonly occupied?: (point: Point) => boolean;
  } = {},
): Point[] {
  const path = [from];
  if ((!direction.x && !direction.y) || force < resistance) {
    return path;
  }
  const ray = bresenhamLine({ x: 0, y: 0 }, direction);
  let signX = 1;
  let signY = 1;
  let position = from;
  let traveled = 0;
  let remaining = force;
  while (remaining >= resistance && traveled < maximumSteps) {
    const index = traveled % (ray.length - 1);
    const deltaX = signX * (ray[index + 1]!.x - ray[index]!.x);
    const deltaY = signY * (ray[index + 1]!.y - ray[index]!.y);
    const next = { x: position.x + deltaX, y: position.y + deltaY };
    const tile = tileAt(content, location, next);
    if (occupied?.(next)) {
      break;
    }
    if (!tile?.passable) {
      if (!bounce || !tile || remaining < 2 * resistance) {
        break;
      }
      const wallX = !tileAt(content, location, { x: next.x, y: position.y })?.passable;
      const wallY = !tileAt(content, location, { x: position.x, y: next.y })?.passable;
      if (wallX || wallX === wallY) {
        signX = -signX;
      }
      if (wallY || wallX === wallY) {
        signY = -signY;
      }
      remaining = Math.floor(remaining / 2);
      path.push(position);
      continue;
    }
    remaining -= resistance + (tile.drag ?? 0);
    if (remaining < 0) {
      break;
    }
    position = next;
    path.push(position);
    traveled += 1;
  }
  return path;
}
