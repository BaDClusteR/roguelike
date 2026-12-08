import type { Point } from "../../core/geometry";
import { cellIndex, cellPoint, neighbors } from "../../core/grid";
import type { Rng } from "../../core/rng";
import type { Door, GeneratorParams } from "../world";
import { carveLine } from "./layout";
import { cardinalCells } from "./sections";

export interface RoomTemplate {
  readonly role: string;
  readonly plan: readonly string[];
}

export function orientRoom(
  plan: RoomTemplate["plan"],
  turns: number,
  reflected: boolean,
): string[] {
  let rows = plan.map((row) => (reflected ? [...row].reverse().join("") : row));
  for (let turn = 0; turn < turns; turn += 1) {
    rows = Array.from(rows[0]!, (_, x) =>
      rows
        .map((row) => row[x]!)
        .reverse()
        .join(""),
    );
  }
  return rows;
}

export type FacilityParams = Extract<GeneratorParams, { kind: "facility" }>;

export function lineFacilityWalls(
  source: FacilityParams,
  tiles: Uint16Array,
  rooms: Int32Array,
  doors: Readonly<Record<number, Door>>,
): void {
  const { width, height, bedrock, wall, floor } = source;
  if (bedrock === undefined || bedrock === wall) {
    return;
  }
  // Line the excavation, including the diagonal corners of rooms.
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const cell = y * width + x;
      if (tiles[cell] !== bedrock) {
        continue;
      }
      const north = cell - width;
      const south = cell + width;
      if (
        tiles[north] === floor ||
        tiles[south] === floor ||
        tiles[cell - 1] === floor ||
        tiles[cell + 1] === floor ||
        doors[north] ||
        doors[south] ||
        doors[cell - 1] ||
        doors[cell + 1] ||
        rooms[north - 1]! >= 0 ||
        rooms[north + 1]! >= 0 ||
        rooms[south - 1]! >= 0 ||
        rooms[south + 1]! >= 0
      ) {
        tiles[cell] = wall;
      }
    }
  }
  // The small layouts can put a room a single tile from the edge.
  for (let cell = 0; cell < tiles.length; cell += 1) {
    const x = cell % width;
    if (
      tiles[cell] !== bedrock ||
      (x > 0 && x < width - 1 && cell >= width && cell < tiles.length - width)
    ) {
      continue;
    }
    if (
      cardinalCells(source, cell).some(
        (next) => tiles[next] === floor || doors[next] !== undefined,
      ) ||
      neighbors(source, cellPoint(cell, width)).some(
        (point) => rooms[cellIndex(point, width)]! >= 0,
      )
    ) {
      tiles[cell] = wall;
    }
  }
}

export function generateFacility(
  source: FacilityParams,
  anchors: readonly Point[],
  templates: readonly RoomTemplate[],
  rng: Rng,
  divideDeck = false,
) {
  const { width, height, floor, wall, bedrock, door, layout, depth } = source;
  if (!door || templates.length === 0) {
    throw new Error("A facility needs room templates and doors.");
  }
  const ship = layout === "ship";
  const bands = ship ? 1 : Math.min(3, 1 + depth);
  const tiles = new Uint16Array(width * height).fill(bedrock ?? wall);
  const rooms = new Int32Array(tiles.length).fill(-1);
  const roles: string[] = [];
  const doors: Record<number, Door> = {};
  const markers: { readonly cell: number; readonly marker: string; readonly room: number }[] = [];
  const at = (x: number, y: number) => cellIndex({ x, y }, width);
  const offset = ship ? 0 : rng.int(-1, 1);
  const hallRows = Array.from(
    { length: bands },
    (_, band) => Math.floor(((2 * band + 1) * height) / (2 * bands)) + offset,
  );
  const x0 = 2;
  carveLine(tiles, width, { x: x0, y: 2 }, { x: x0, y: height - 3 }, floor);
  for (const point of anchors) {
    carveLine(tiles, width, point, { x: x0, y: point.y }, floor);
  }

  for (const hall of hallRows) {
    carveLine(tiles, width, { x: x0, y: hall }, { x: width - 3, y: hall }, floor);
    for (let lot = 7; lot < width - 10; lot += 10) {
      const prepare = () => {
        const template = rng.pick(templates);
        const pattern = orientRoom(template.plan, rng.int(0, 3), rng.chance(50));
        const left = lot + rng.int(0, 8 - pattern[0]!.length);
        return { template, pattern, left, doorway: left + rng.int(1, pattern[0]!.length - 2) };
      };
      const first = prepare();
      for (const side of [-1, 1]) {
        const { template, pattern, left, doorway } = ship || side < 0 ? first : prepare();
        const room = roles.length;
        roles.push(template.role);
        for (const [dy, row] of pattern.entries()) {
          for (const [dx, symbol] of [...row].entries()) {
            const cell = at(left + dx, hall + side * (dy + 2));
            if (symbol === "#") {
              tiles[cell] = wall;
              continue;
            }
            tiles[cell] = floor;
            rooms[cell] = room;
            if (symbol !== ".") {
              markers.push({ cell, marker: symbol, room });
            }
          }
        }
        const cell = at(doorway, hall + side);
        tiles[cell] = door.closedTile;
        doors[cell] = { ...door, open: false };
      }
    }
  }
  lineFacilityWalls(source, tiles, rooms, doors);

  // Airlock doors at both ends of a wreck's central corridor.
  if (ship) {
    const hall = hallRows[0]!;
    for (const direction of [-1, 1]) {
      const x = direction < 0 ? x0 + 2 : width - 4;
      const cell = at(x, hall);
      tiles[cell] = door.closedTile;
      doors[cell] = { ...door, open: false };
    }
  }
  if (ship && divideDeck) {
    for (let x = 16; x < width - 8; x += 10) {
      const cell = at(x, hallRows[0]!);
      tiles[cell] = door.closedTile;
      doors[cell] = { ...door, open: false };
    }
  }
  return { tiles, rooms, roles, doors, markers };
}
