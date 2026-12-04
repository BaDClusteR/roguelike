import type { Point } from "../../sim/core/geometry";
import type { GridSize } from "../../sim/core/grid";

const FOLLOW_MARGIN = 6;

function followAxis(
  previous: number | undefined,
  map: number,
  view: number,
  target: number,
  requested: number,
): number {
  if (map <= view) {
    return -Math.floor((view - map) / 2);
  }
  const margin = Math.min(requested, Math.max(0, Math.floor((view - 2) / 2)));
  const current = previous ?? target - Math.floor(view / 2);
  const origin = Math.min(Math.max(current, target - view + margin + 1), target - margin);
  return Math.max(0, Math.min(origin, map - view));
}

export function followCamera(
  previous: Point | undefined,
  map: GridSize,
  view: GridSize,
  hero: Point,
  margin = FOLLOW_MARGIN,
): Point {
  return {
    x: followAxis(previous?.x, map.width, view.width, hero.x, margin),
    y: followAxis(previous?.y, map.height, view.height, hero.y, margin),
  };
}
