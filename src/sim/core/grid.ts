import type { Point } from "./geometry";
import { DIRECTIONS, step } from "./geometry";

export interface GridSize {
  readonly width: number;
  readonly height: number;
}

export function isInBounds(grid: GridSize, point: Point): boolean {
  const { x, y } = point;
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    y >= 0 &&
    x < grid.width &&
    y < grid.height
  );
}

export function cellIndex(point: Point, width: number): number {
  return point.y * width + point.x;
}

export function cellPoint(index: number, width: number): Point {
  return { x: index % width, y: Math.floor(index / width) };
}

export function neighbors(grid: GridSize, point: Point): Point[] {
  return DIRECTIONS.map((direction) => step(point, direction)).filter((neighbor) =>
    isInBounds(grid, neighbor),
  );
}
