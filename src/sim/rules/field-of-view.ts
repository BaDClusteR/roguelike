import type { Point } from "../core/geometry";
import type { GridSize } from "../core/grid";
import { cellIndex, isInBounds } from "../core/grid";

interface Slope {
  readonly rise: number;
  readonly run: number;
}

interface Row {
  readonly depth: number;
  readonly start: Slope;
  readonly end: Slope;
}

const axes = [
  { forward: { x: 0, y: -1 }, sideways: { x: 1, y: 0 } },
  { forward: { x: 1, y: 0 }, sideways: { x: 0, y: 1 } },
  { forward: { x: 0, y: 1 }, sideways: { x: 1, y: 0 } },
  { forward: { x: -1, y: 0 }, sideways: { x: 0, y: 1 } },
] as const;

export function fieldOfView(
  grid: GridSize,
  origin: Point,
  radius: number,
  isOpaque: (index: number) => boolean,
): Uint8Array {
  const visible = new Uint8Array(grid.width * grid.height);
  if (!isInBounds(grid, origin)) {
    return visible;
  }
  visible[cellIndex(origin, grid.width)] = 1;
  const limit = Math.min(radius, Math.max(grid.width, grid.height) - 1);

  // Symmetric shadowcasting models transparent cells as points and opaque cells as diamonds.
  // Rational slopes keep half-cell decisions stable in every quadrant.
  for (const { forward, sideways } of axes) {
    const rows: Row[] = [{ depth: 1, start: { rise: -1, run: 1 }, end: { rise: 1, run: 1 } }];
    for (const { depth, start, end } of rows) {
      if (depth > limit) {
        continue;
      }
      const first = Math.floor((2 * depth * start.rise + start.run) / (2 * start.run));
      const last = Math.ceil((2 * depth * end.rise - end.run) / (2 * end.run));
      let openStart = start;
      let previousOpaque: boolean | undefined;

      for (let col = first; col <= last; col += 1) {
        const point = {
          x: origin.x + depth * forward.x + col * sideways.x,
          y: origin.y + depth * forward.y + col * sideways.y,
        };
        const inside = isInBounds(grid, point);
        const index = cellIndex(point, grid.width);
        const opaque = !inside || isOpaque(index);
        const symmetric =
          col * openStart.run >= depth * openStart.rise && col * end.run <= depth * end.rise;
        if (inside && (opaque || symmetric)) {
          visible[index] = 1;
        }

        const edge = { rise: 2 * col - 1, run: 2 * depth };
        if (previousOpaque === false && opaque) {
          rows.push({ depth: depth + 1, start: openStart, end: edge });
        } else if (previousOpaque === true && !opaque) {
          openStart = edge;
        }
        previousOpaque = opaque;
      }
      if (previousOpaque === false) {
        rows.push({ depth: depth + 1, start: openStart, end });
      }
    }
  }
  return visible;
}
