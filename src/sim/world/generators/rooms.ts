import type { Point } from "../../core/geometry";
import { cellIndex, cellPoint, isInBounds, neighbors } from "../../core/grid";
import type { Rng } from "../../core/rng";
import type { LocationState } from "../../state/state";
import type { GeneratorParams } from "../world";
import { carveLine } from "./layout";

export function generateRooms(
  params: GeneratorParams,
  anchors: readonly Point[],
  rng: Rng,
): Pick<LocationState, "tiles" | "doors"> & { readonly centers: readonly Point[] } {
  const { width, height, floor, wall, bedrock, door } = params;
  const tiles = new Uint16Array(width * height).fill(wall);
  const rooms = new Uint8Array(tiles.length);
  const centers: Point[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const order = row % 2 === 0 ? column : 2 - column;
      const left = Math.floor((order * width) / 3) + 2;
      const top = Math.floor((row * height) / 3) + 2;
      const limitX = Math.floor(((order + 1) * width) / 3) - 2;
      const limitY = Math.floor(((row + 1) * height) / 3) - 2;
      const spanX = rng.int(3, limitX - left);
      const spanY = rng.int(3, limitY - top);
      const x = rng.int(left, limitX - spanX);
      const y = rng.int(top, limitY - spanY);
      for (let j = y; j < y + spanY; j += 1) {
        const start = cellIndex({ x, y: j }, width);
        tiles.fill(floor, start, start + spanX);
        rooms.fill(1, start, start + spanX);
      }
      centers.push({ x: x + Math.floor(spanX / 2), y: y + Math.floor(spanY / 2) });
    }
  }
  for (let index = 1; index < centers.length; index += 1) {
    carveLine(tiles, width, centers[index - 1]!, centers[index]!, floor);
  }
  anchors.forEach((point, index) => {
    carveLine(tiles, width, point, centers[index % centers.length]!, floor);
  });

  const isFloor = (point: Point) =>
    isInBounds(params, point) && tiles[cellIndex(point, width)] === floor;
  if (bedrock !== undefined) {
    for (let index = 0; index < tiles.length; index += 1) {
      if (tiles[index] === wall && !neighbors(params, cellPoint(index, width)).some(isFloor)) {
        tiles[index] = bedrock;
      }
    }
  }
  if (!door) {
    return { tiles, centers };
  }
  const isRoom = (point: Point) =>
    isInBounds(params, point) && rooms[cellIndex(point, width)] === 1;
  const candidates: number[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const point = { x, y };
      if (!isFloor(point) || isRoom(point) || anchors.some((p) => p.x === x && p.y === y)) {
        continue;
      }
      const sides = [
        { x: x - 1, y },
        { x: x + 1, y },
        { x, y: y - 1 },
        { x, y: y + 1 },
      ];
      const [left, right, up, down] = sides.map(isFloor);
      if (
        ((left && right && !up && !down) || (up && down && !left && !right)) &&
        sides.filter(isRoom).length === 1
      ) {
        candidates.push(cellIndex(point, width));
      }
    }
  }
  const doors: NonNullable<LocationState["doors"]> = {};
  for (const index of rng.shuffle(candidates).slice(0, 8)) {
    doors[index] = { ...door, open: true };
    tiles[index] = door.openTile;
  }
  return { tiles, doors, centers };
}
