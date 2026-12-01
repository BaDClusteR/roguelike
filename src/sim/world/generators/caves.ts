import { distanceSquared } from "../../core/geometry";
import type { Point } from "../../core/geometry";
import { cellIndex, neighbors } from "../../core/grid";
import type { Rng } from "../../core/rng";
import type { GeneratorParams } from "../world";
import { carveLine, regions } from "./layout";

export function generateCaves(
  params: GeneratorParams,
  anchors: readonly Point[],
  rng: Rng,
): Uint16Array {
  const { width, height, floor, wall } = params;
  let tiles = new Uint16Array(width * height).fill(wall);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      tiles[cellIndex({ x, y }, width)] = rng.chance(47) ? wall : floor;
    }
  }
  for (let iteration = 0; iteration < 5; iteration += 1) {
    const next = tiles.slice();
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const point = { x, y };
        const rock = neighbors(params, point).filter(
          (p) => tiles[cellIndex(p, width)] === wall,
        ).length;
        const index = cellIndex(point, width);
        next[index] = rock >= (tiles[index] === wall ? 4 : 5) ? wall : floor;
      }
    }
    tiles = next;
  }

  const main = regions(params, tiles, floor).sort((a, b) => b.length - a.length)[0] ?? [];
  tiles.fill(wall);
  if (main.length < 5) {
    const center = { x: Math.floor(width / 2), y: Math.floor(height / 2) };
    main.push(center, ...neighbors(params, center));
  }
  for (const point of main) {
    tiles[cellIndex(point, width)] = floor;
  }
  for (const anchor of anchors) {
    const closest = main.reduce((best, point) =>
      distanceSquared(point, anchor) < distanceSquared(best, anchor) ? point : best,
    );
    carveLine(tiles, width, anchor, closest, floor);
  }
  return tiles;
}
