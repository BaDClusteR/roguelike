import type { Point } from "../../core/geometry";
import { cellIndex, cellPoint, neighbors } from "../../core/grid";
import type { GridSize } from "../../core/grid";

export function carveLine(
  tiles: Uint16Array,
  width: number,
  from: Point,
  to: Point,
  floor: number,
): void {
  let { x, y } = from;
  tiles[cellIndex(from, width)] = floor;
  while (x !== to.x || y !== to.y) {
    if (x !== to.x) {
      x += Math.sign(to.x - x);
    } else {
      y += Math.sign(to.y - y);
    }
    tiles[cellIndex({ x, y }, width)] = floor;
  }
}

export function regions(grid: GridSize, tiles: Uint16Array, floor: number): Point[][] {
  const marked = new Uint8Array(tiles.length);
  const areas: Point[][] = [];
  for (let index = 0; index < tiles.length; index += 1) {
    if (tiles[index] !== floor || marked[index]) {
      continue;
    }
    const area = [cellPoint(index, grid.width)];
    marked[index] = 1;
    for (const point of area) {
      for (const neighbor of neighbors(grid, point)) {
        const next = cellIndex(neighbor, grid.width);
        if (tiles[next] === floor && !marked[next]) {
          marked[next] = 1;
          area.push(neighbor);
        }
      }
    }
    areas.push(area);
  }
  return areas;
}

// A doorway belongs in a straight, one-cell opening between a room and a corridor.
export function doorwayCells(
  { width, height }: GridSize,
  floor: (cell: number) => boolean,
  room: (cell: number) => boolean,
  anchors: readonly Point[],
): number[] {
  const reserved = new Set(anchors.map((point) => cellIndex(point, width)));
  const candidates: number[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const cell = y * width + x;
      if (!floor(cell) || room(cell) || reserved.has(cell)) {
        continue;
      }
      const sides = [cell - 1, cell + 1, cell - width, cell + width];
      const [left, right, up, down] = sides.map(floor);
      const straight = (left && right && !up && !down) || (up && down && !left && !right);
      if (straight && sides.filter(room).length === 1) {
        candidates.push(cell);
      }
    }
  }
  return candidates;
}
