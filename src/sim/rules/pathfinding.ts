import type { Direction, Point } from "../core/geometry";
import { chebyshevDistance, DIRECTIONS, step } from "../core/geometry";
import type { GridSize } from "../core/grid";
import { cellIndex, isInBounds } from "../core/grid";

interface PathNode {
  readonly point: Point;
  readonly cost: number;
  readonly remaining: number;
  readonly via?: { readonly from: PathNode; readonly direction: Direction };
}

export function findPath(
  grid: GridSize,
  start: Point,
  goal: Point,
  canEnter: (point: Point) => boolean,
  maxVisited: number,
): Direction[] | undefined {
  if (!isInBounds(grid, start) || !isInBounds(grid, goal)) {
    return;
  }
  const range = chebyshevDistance(start, goal);
  if (range === 0) {
    return [];
  }
  if (!canEnter(goal)) {
    return;
  }

  const first = { point: start, cost: 0, remaining: range };
  const frontier: PathNode[] = [first];
  const best = new Map([[cellIndex(start, grid.width), 0]]);
  let visited = 0;

  while (frontier.length > 0 && visited < maxVisited) {
    let selected = 0;
    for (const [index, node] of frontier.entries()) {
      const current = frontier[selected];
      if (!current) {
        break;
      }
      const score = node.cost + node.remaining;
      const bestScore = current.cost + current.remaining;
      if (score < bestScore || (score === bestScore && node.remaining < current.remaining)) {
        selected = index;
      }
    }
    const [node] = frontier.splice(selected, 1);
    if (!node || node.cost !== best.get(cellIndex(node.point, grid.width))) {
      continue;
    }
    visited += 1;
    if (node.remaining === 0) {
      const path: Direction[] = [];
      for (let via = node.via; via; via = via.from.via) {
        path.push(via.direction);
      }
      return path.reverse();
    }

    const cost = node.cost + 1;
    for (const direction of DIRECTIONS) {
      const point = step(node.point, direction);
      if (!isInBounds(grid, point) || !canEnter(point)) {
        continue;
      }
      const index = cellIndex(point, grid.width);
      if (cost >= (best.get(index) ?? Infinity)) {
        continue;
      }
      best.set(index, cost);
      frontier.push({
        point,
        cost,
        remaining: chebyshevDistance(point, goal),
        via: { from: node, direction },
      });
    }
  }
}

export function distanceMap(
  grid: GridSize,
  origin: Point,
  canEnter: (point: Point) => boolean,
  maxDistance: number,
): ReadonlyMap<number, number> {
  const distances = new Map<number, number>();
  if (!isInBounds(grid, origin)) {
    return distances;
  }
  distances.set(cellIndex(origin, grid.width), 0);
  const frontier = [{ point: origin, distance: 0 }];
  // Every step costs one, so a FIFO frontier visits cells in Dijkstra order.
  for (const { point, distance } of frontier) {
    if (distance >= maxDistance) {
      continue;
    }
    for (const direction of DIRECTIONS) {
      const next = step(point, direction);
      const index = cellIndex(next, grid.width);
      if (!isInBounds(grid, next) || distances.has(index) || !canEnter(next)) {
        continue;
      }
      distances.set(index, distance + 1);
      frontier.push({ point: next, distance: distance + 1 });
    }
  }
  return distances;
}
