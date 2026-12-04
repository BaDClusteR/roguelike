import type { Point } from "../../core/geometry";
import { CELL_FACES, step } from "../../core/geometry";
import type { GridSize } from "../../core/grid";
import { cellIndex, cellPoint, isInBounds } from "../../core/grid";
import type { Rng } from "../../core/rng";
import type { Door, GeneratorParams } from "../world";
import { carveLine, doorwayCells } from "./layout";
import { cardinalCells } from "./sections";

interface MazeParameters extends GridSize {
  readonly floor: number;
  readonly wall: number;
  readonly passageWidth: number;
  readonly deadEndRemoval: number;
  readonly rooms?: number;
}

export function generateMaze(
  params: MazeParameters,
  anchors: readonly Point[],
  rng: Rng,
): Uint16Array {
  return generateMazeLayout(params, anchors, rng).tiles;
}

export function generateMazeLayout(params: MazeParameters, anchors: readonly Point[], rng: Rng) {
  const { width, height, floor, wall, passageWidth, deadEndRemoval } = params;
  const roomCount = params.rooms ?? 0;
  const pitch = passageWidth + 1;
  const grid = { width: Math.floor((width - 1) / pitch), height: Math.floor((height - 1) / pitch) };
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    !Number.isSafeInteger(passageWidth) ||
    passageWidth < 1 ||
    passageWidth > 4 ||
    !Number.isSafeInteger(deadEndRemoval) ||
    deadEndRemoval < 0 ||
    deadEndRemoval > 100 ||
    !Number.isSafeInteger(roomCount) ||
    roomCount < 0 ||
    grid.width < 2 ||
    grid.height < 2 ||
    anchors.some((point) => !isInBounds(params, point))
  ) {
    throw new RangeError("Invalid maze parameters.");
  }

  const size = grid.width * grid.height;
  const tiles = new Uint16Array(width * height).fill(wall);
  const rooms = new Int32Array(tiles.length).fill(-1);
  const degree = new Uint8Array(size);
  const links = new Set<number>();
  const linkKey = (a: number, b: number) => Math.min(a, b) * size + Math.max(a, b);
  const choices = (index: number) => {
    const point = cellPoint(index, grid.width);
    return CELL_FACES.map((direction) => step(point, direction))
      .filter((next) => isInBounds(grid, next))
      .map((next) => cellIndex(next, grid.width));
  };
  const topLeft = (index: number): Point => ({
    x: (index % grid.width) * pitch + 1,
    y: Math.floor(index / grid.width) * pitch + 1,
  });
  const open = (a: number, b: number) => {
    const key = linkKey(a, b);
    if (links.has(key)) {
      return;
    }
    const from = topLeft(a);
    const to = topLeft(b);
    const left = Math.min(from.x, to.x);
    const right = Math.max(from.x, to.x) + passageWidth;
    for (let y = Math.min(from.y, to.y); y < Math.max(from.y, to.y) + passageWidth; y += 1) {
      tiles.fill(floor, y * width + left, y * width + right);
    }
    degree[a]! += 1;
    degree[b]! += 1;
    links.add(key);
  };

  if (roomCount > 0) {
    const occupied = new Set<number>();
    const candidates = Array.from({ length: size }, (_, index) => index).filter(
      (index) => index % grid.width < grid.width - 1 && index < size - grid.width,
    );
    let label = 0;
    for (const top of rng.shuffle(candidates)) {
      if (label >= roomCount) {
        break;
      }
      const bottom = top + grid.width;
      const cells = [top, top + 1, bottom, bottom + 1];
      if (cells.some((cell) => occupied.has(cell))) {
        continue;
      }
      cells.forEach((cell) => occupied.add(cell));
      open(top, top + 1);
      open(top, bottom);
      open(top + 1, bottom + 1);
      open(bottom, bottom + 1);
      const from = topLeft(top);
      const to = topLeft(bottom + 1);
      for (let y = from.y; y < to.y + passageWidth; y += 1) {
        tiles.fill(floor, y * width + from.x, y * width + to.x + passageWidth);
        rooms.fill(label, y * width + from.x, y * width + to.x + passageWidth);
      }
      label += 1;
    }
  }

  const first = rng.int(0, size - 1);
  const visited = new Uint8Array(size);
  const path = [first];
  visited[first] = 1;
  while (path.length > 0) {
    const index = path.at(-1)!;
    const options = choices(index).filter((next) => !visited[next]);
    if (options.length > 0) {
      const next = rng.pick(options);
      open(index, next);
      visited[next] = 1;
      path.push(next);
    } else {
      path.pop();
    }
  }

  const deadEnds = rng.shuffle(Array.from(degree.keys()).filter((index) => degree[index] === 1));
  let braided = 0;
  const goal = Math.round((deadEnds.length * deadEndRemoval) / 100);
  for (const index of deadEnds) {
    if (braided >= goal) {
      break;
    }
    if (degree[index] !== 1) {
      continue;
    }
    const options = choices(index).filter((next) => !links.has(linkKey(index, next)));
    if (options.length > 0) {
      const next = rng.pick(options);
      braided += degree[next] === 1 ? 2 : 1;
      open(index, next);
    }
  }
  for (const point of anchors) {
    const nearest = {
      x: Math.min(grid.width - 1, Math.max(0, Math.round((point.x - 1) / pitch))),
      y: Math.min(grid.height - 1, Math.max(0, Math.round((point.y - 1) / pitch))),
    };
    carveLine(tiles, width, point, topLeft(cellIndex(nearest, grid.width)), floor);
  }
  return { tiles, rooms };
}

export function mazeDoors(
  source: Extract<GeneratorParams, { kind: "maze" }>,
  tiles: Uint16Array,
  rooms: Int32Array,
  anchors: readonly Point[],
): Record<number, Door> {
  const { door, floor } = source;
  const doors: Record<number, Door> = {};
  if (!door) {
    return doors;
  }
  const candidates = doorwayCells(
    source,
    (cell) => tiles[cell] === floor,
    (cell) => rooms[cell]! >= 0,
    anchors,
  );
  for (const cell of candidates) {
    if (cardinalCells(source, cell).every((next) => !doors[next])) {
      tiles[cell] = door.closedTile;
      doors[cell] = { ...door, open: false };
    }
  }
  return doors;
}
