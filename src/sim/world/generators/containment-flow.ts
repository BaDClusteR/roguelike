import { DIRECTIONS, step } from "../../core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../../core/grid";
import type { GridSize } from "../../core/grid";

export const UNREACHABLE = 0xffff;

export function containmentFlow(grid: GridSize, directions = DIRECTIONS) {
  const size = grid.width * grid.height;
  const neighbors = new Int32Array(size * directions.length).fill(-1);
  for (let cell = 0; cell < size; cell += 1) {
    const point = cellPoint(cell, grid.width);
    for (const [index, direction] of directions.entries()) {
      const next = step(point, direction);
      if (isInBounds(grid, next)) {
        neighbors[cell * directions.length + index] = cellIndex(next, grid.width);
      }
    }
  }
  const queue = new Int32Array(size);
  return (
    sources: readonly number[],
    open: Uint8Array,
    distance: Uint16Array,
    limit = UNREACHABLE - 1,
    sectors?: Uint8Array,
  ): void => {
    distance.fill(UNREACHABLE);
    let end = 0;
    for (const cell of sources) {
      if (distance[cell] === UNREACHABLE) {
        distance[cell] = 0;
        queue[end++] = cell;
      }
    }
    for (let head = 0; head < end; head += 1) {
      const cell = queue[head]!;
      const nextCost = distance[cell]! + 1;
      if (nextCost > limit) {
        continue;
      }
      const first = cell * directions.length;
      for (let edge = first; edge < first + directions.length; edge += 1) {
        const next = neighbors[edge]!;
        if (
          open[next] &&
          distance[next] === UNREACHABLE &&
          (!sectors || sectors[cell] === sectors[next])
        ) {
          distance[next] = nextCost;
          queue[end++] = next;
        }
      }
    }
  };
}
