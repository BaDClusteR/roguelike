export interface Point {
  readonly x: number;
  readonly y: number;
}

export function distanceSquared(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

const offsets = {
  north: { x: 0, y: -1 },
  northEast: { x: 1, y: -1 },
  east: { x: 1, y: 0 },
  southEast: { x: 1, y: 1 },
  south: { x: 0, y: 1 },
  southWest: { x: -1, y: 1 },
  west: { x: -1, y: 0 },
  northWest: { x: -1, y: -1 },
} as const satisfies Record<string, Point>;

export type Direction = keyof typeof offsets;
export const DIRECTIONS: readonly Direction[] = Object.keys(offsets) as Direction[];
export const CELL_FACES = ["north", "east", "south", "west"] as const;
export type CellFace = (typeof CELL_FACES)[number];

export function step(point: Point, direction: Direction): Point {
  const offset = offsets[direction];
  return { x: point.x + offset.x, y: point.y + offset.y };
}

export function chebyshevDistance(from: Point, to: Point): number {
  return Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
}

// Canonical endpoint order makes a tie in either direction go through the same cells.
export function bresenhamLine(from: Point, to: Point): Point[] {
  const ordered = from.x < to.x || (from.x === to.x && from.y <= to.y);
  const start = ordered ? from : to;
  const end = ordered ? to : from;
  const dx = Math.abs(end.x - start.x);
  const dy = -Math.abs(end.y - start.y);
  const sx = start.x < end.x ? 1 : -1;
  const sy = start.y < end.y ? 1 : -1;
  let { x, y } = start;
  let error = dx + dy;
  const line = [{ x, y }];
  while (x !== end.x || y !== end.y) {
    const doubled = error * 2;
    if (doubled >= dy) {
      error += dy;
      x += sx;
    }
    if (doubled <= dx) {
      error += dx;
      y += sy;
    }
    line.push({ x, y });
  }
  return ordered ? line : line.reverse();
}

// A diagonal ray touches the two faces next to its last step.
export function cellFaceMask(cell: Point, origin: Point): number {
  const previous = bresenhamLine(origin, cell).at(-2);
  if (!previous) {
    return (1 << CELL_FACES.length) - 1;
  }
  return (
    (previous.y < cell.y ? 1 : 0) |
    (previous.x > cell.x ? 2 : 0) |
    (previous.y > cell.y ? 4 : 0) |
    (previous.x < cell.x ? 8 : 0)
  );
}
