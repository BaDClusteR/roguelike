import { chebyshevDistance } from "../../core/geometry";
import type { Point } from "../../core/geometry";
import { cellIndex, cellPoint } from "../../core/grid";
import type { Rng } from "../../core/rng";
import type { Door } from "../world";
import { orientRoom } from "./facility";
import type { FacilityParams, RoomTemplate } from "./facility";
import { lineLaboratoryWalls, placeLaboratoryBoundary } from "./facility-bsp";
import type { LaboratoryTerrain } from "./facility-bsp";
import type { GenerationTheme } from "./dungeon";
import { carveLine } from "./layout";
import { cardinalCells } from "./sections";

interface Range {
  readonly first: number;
  readonly last: number;
}

interface Wing {
  readonly x: Range;
  readonly y: Range;
}

function split(size: number, margin: number, rng: Rng): Range[] {
  const count = size >= 124 ? 3 : 2;
  let remaining = Math.floor((size - 1 - 2 * margin) / 2) + 2 - count;
  let first = margin;
  return Array.from({ length: count }, (_, index) => {
    const left = count - index;
    const span = left === 1 ? remaining : Math.floor(remaining / left) + rng.int(-2, 2);
    const last = first + 2 * (span - 1);
    const range = { first, last };
    remaining -= span;
    first = last + 4;
    return range;
  });
}

export function generateFacilityRoomMazes(
  source: FacilityParams,
  anchors: readonly Point[],
  templates: readonly RoomTemplate[],
  entryRoom: RoomTemplate | undefined,
  rng: Rng,
  terrain: LaboratoryTerrain,
  compactRole?: string,
  toilets?: NonNullable<GenerationTheme["laboratoryAmenities"]>["toilets"],
) {
  const { width, height, floor, wall, bedrock, door } = source;
  if (!door) {
    throw new Error("A facility needs doors.");
  }
  const roomDoor = door;
  const rock = bedrock ?? wall;
  const tiles = new Uint16Array(width * height).fill(rock);
  const rooms = new Int32Array(tiles.length).fill(-1);
  const doors: Record<number, Door> = {};
  const roles: string[] = [];
  const markers: { cell: number; marker: string; room: number }[] = [];
  const margin = (terrain.rockBorder ?? 0) + 2;
  const columns = split(width, margin, rng);
  const rows = split(height, margin, rng);
  const wings = rows.flatMap((y) => columns.map((x) => ({ x, y })));
  const index = (x: number, y: number) => y * width + x;
  const at = (point: Point) => cellIndex(point, width);
  const point = (cell: number) => cellPoint(cell, width);
  const anchorCells = new Set(anchors.map(at));
  const open = (cell: number) => tiles[cell] === floor || doors[cell] !== undefined;
  const draw = (from: Point, to: Point) => carveLine(tiles, width, from, to, floor);

  function doorway(cell: number): void {
    doors[cell] = { ...roomDoor, open: false };
    tiles[cell] = roomDoor.closedTile;
  }

  function placeRoom(rect: Wing, template?: RoomTemplate): void {
    const room = roles.length;
    roles.push(template?.role ?? "");
    const centerX = Math.floor((rect.x.first + rect.x.last) / 2);
    const centerY = Math.floor((rect.y.first + rect.y.last) / 2);
    const plan = template?.plan;
    const left = plan
      ? rect.x.first + Math.floor((rect.x.last - rect.x.first + 1 - plan[0]!.length) / 2)
      : 0;
    const top = plan
      ? rect.y.first + Math.floor((rect.y.last - rect.y.first + 1 - plan.length) / 2)
      : 0;
    for (let y = rect.y.first; y <= rect.y.last; y += 1) {
      for (let x = rect.x.first; x <= rect.x.last; x += 1) {
        const cell = index(x, y);
        const marker = plan?.[y - top]?.[x - left];
        if (marker === "#") {
          tiles[cell] = wall;
        } else {
          tiles[cell] = floor;
          rooms[cell] = room;
          if (marker && marker !== ".") {
            markers.push({ cell, marker, room });
          } else if (!plan && x === centerX && y === centerY) {
            markers.push({ cell, marker: "L", room });
          }
        }
      }
    }
  }

  const first = wings[0]!;
  const entry = anchors[0]!;
  const guardApproach: number[] = [];
  if (entryRoom) {
    const left =
      first.x.first + 2 * rng.int(7, Math.min(17, (first.x.last - first.x.first - 8) / 2));
    const top = first.y.first + 4;
    const right = left + 2 * Math.floor(entryRoom.plan[0]!.length / 2);
    const bottom = top + 2 * Math.floor(entryRoom.plan.length / 2);
    placeRoom({ x: { first: left, last: right }, y: { first: top, last: bottom } }, entryRoom);
    const passage = { x: left + 2, y: top - 2 };
    const start = { x: first.x.first, y: passage.y };
    draw(entry, start);
    draw(start, passage);
    for (let x = start.x; x <= passage.x; x += 2) {
      guardApproach.push(index(x, passage.y));
    }
    doorway(index(passage.x, top - 1));
  }
  const connectingRooms: Wing[] = [];
  const northDoors = new Set<Wing>();
  if (toilets) {
    const candidates = wings.flatMap((wing) => {
      const places: Point[] = [];
      for (let y = wing.y.first + 2; y + 6 <= wing.y.last; y += 2) {
        for (let x = wing.x.first + 2; x + 16 <= wing.x.last; x += 2) {
          let clear = true;
          for (let row = y - 2; row <= y + 6 && clear; row += 1) {
            for (let col = x - 2; col <= x + 16; col += 1) {
              const cell = index(col, row);
              if (tiles[cell] !== rock || anchorCells.has(cell)) {
                clear = false;
                break;
              }
            }
          }
          if (clear) {
            places.push({ x, y });
          }
        }
      }
      return places;
    });
    if (candidates.length) {
      const { x, y } = rng.pick(candidates);
      for (const [side, role] of [toilets.men, toilets.women].entries()) {
        const left = x + side * 8;
        const rect = { x: { first: left, last: left + 6 }, y: { first: y, last: y + 4 } };
        placeRoom(rect, { role, plan: [".......", ".......", ".......", "#D#D#D#", "#W#W#W#"] });
        connectingRooms.push(rect);
        northDoors.add(rect);
        for (const offset of [1, 3, 5]) {
          const door = index(left + offset, y + 3);
          const fixture = index(left + offset, y + 4);
          doorway(door);
          rooms[door] = -1;
          rooms[fixture] = roles.length;
          roles.push(toilets.stall);
        }
      }
    }
  }
  for (const wing of wings) {
    const spanX = (wing.x.last - wing.x.first) / 2;
    const spanY = (wing.y.last - wing.y.first) / 2;
    const attempts = spanX * spanY;
    let serviceRooms = 0;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const large = attempt < attempts / 2;
      const service = compactRole !== undefined && serviceRooms < 4;
      const dx = service ? rng.int(1, 2) : large ? rng.int(3, 6) : rng.int(2, 4);
      const dy = service ? 3 - dx : large ? rng.int(3, 6) : rng.int(2, 4);
      const x = wing.x.first + 2 * rng.int(1, spanX - dx - 1);
      const y = wing.y.first + 2 * rng.int(1, spanY - dy - 1);
      const endX = x + 2 * dx;
      const endY = y + 2 * dy;
      let clear = true;
      for (let row = y - 2; clear && row <= endY + 2; row += 1) {
        for (let cell = index(x - 2, row); cell <= index(endX + 2, row); cell += 1) {
          if (tiles[cell] !== rock || anchorCells.has(cell)) {
            clear = false;
            break;
          }
        }
      }
      if (!clear) {
        continue;
      }
      const original = service
        ? { role: compactRole, plan: ["..."] }
        : templates.length && rng.chance(67)
          ? rng.pick(templates)
          : undefined;
      const plan = original && orientRoom(original.plan, rng.int(0, 3), rng.chance(50));
      const template =
        original && plan && plan.length <= endY - y + 1 && plan[0]!.length <= endX - x + 1
          ? { ...original, plan }
          : undefined;
      const rect = { x: { first: x, last: endX }, y: { first: y, last: endY } };
      placeRoom(rect, template);
      connectingRooms.push(rect);
      serviceRooms += Number(service);
    }
  }

  const seen = new Uint8Array(tiles.length);
  const wingNodes: number[] = [];
  function grow(wing: Wing, initial: readonly number[]): void {
    const cells = [...initial];
    for (const cell of cells) {
      seen[cell] = 1;
      tiles[cell] = floor;
    }
    for (const cell of cells) {
      const { x, y } = point(cell);
      const next = [
        x > wing.x.first ? cell - 2 : -1,
        x < wing.x.last ? cell + 2 : -1,
        y > wing.y.first ? cell - 2 * width : -1,
        y < wing.y.last ? cell + 2 * width : -1,
      ].filter((target) => target >= 0 && tiles[target] === rock && !seen[target]);
      for (const target of rng.shuffle(next)) {
        tiles[(cell + target) / 2] = floor;
        tiles[target] = floor;
        seen[target] = 1;
        cells.push(target);
      }
    }
  }
  for (const wing of wings) {
    const center = {
      x: wing.x.first + 2 * Math.round((wing.x.last - wing.x.first) / 4),
      y: wing.y.first + 2 * Math.round((wing.y.last - wing.y.first) / 4),
    };
    let start = index(wing.x.first, wing.y.first);
    for (let y = wing.y.first; y <= wing.y.last; y += 2) {
      for (let x = wing.x.first; x <= wing.x.last; x += 2) {
        const cell = index(x, y);
        if (
          tiles[cell] === rock &&
          chebyshevDistance({ x, y }, center) < chebyshevDistance(point(start), center)
        ) {
          start = cell;
        }
      }
    }
    grow(wing, wing === first && guardApproach.length ? guardApproach : [start]);
    for (let y = wing.y.first; y <= wing.y.last; y += 2) {
      for (let x = wing.x.first; x <= wing.x.last; x += 2) {
        const cell = index(x, y);
        if (seen[cell]) {
          wingNodes.push(cell);
        }
      }
    }
  }
  for (const rect of connectingRooms) {
    const entrances: number[] = [];
    for (let x = rect.x.first + 2; x < rect.x.last; x += 2) {
      entrances.push(index(x, rect.y.first - 1));
      if (!northDoors.has(rect)) {
        entrances.push(index(x, rect.y.last + 1));
      }
    }
    if (!northDoors.has(rect)) {
      for (let y = rect.y.first + 2; y < rect.y.last; y += 2) {
        entrances.push(index(rect.x.first - 1, y), index(rect.x.last + 1, y));
      }
    }
    const candidates = entrances.filter((cell) => {
      const around = cardinalCells(source, cell);
      return around.filter(open).length === 2 && around.some((next) => !!seen[next]);
    });
    doorway(rng.pick(candidates));
  }

  for (const y of rows) {
    for (let column = 1; column < columns.length; column += 1) {
      const lane = y.first + 2 * rng.int(2, (y.last - y.first) / 2 - 2);
      draw({ x: columns[column - 1]!.last, y: lane }, { x: columns[column]!.first, y: lane });
    }
  }
  for (const x of columns) {
    for (let row = 1; row < rows.length; row += 1) {
      const lane = x.first + 2 * rng.int(2, (x.last - x.first) / 2 - 2);
      draw({ x: lane, y: rows[row - 1]!.last }, { x: lane, y: rows[row]!.first });
    }
  }
  for (const anchor of anchors) {
    if (open(at(anchor))) {
      continue;
    }
    const distance = ({ x, y }: Point) => Math.abs(x - anchor.x) + Math.abs(y - anchor.y);
    const closest = wingNodes.reduce((best, cell) =>
      distance(point(cell)) < distance(point(best)) ? cell : best,
    );
    draw(anchor, point(closest));
  }

  // Keep a few short service dead ends for cave-ins, plus every entry and room connection.
  const keep = new Set(anchorCells);
  const caps = wingNodes.flatMap((cell) => {
    const { x, y } = point(cell);
    const outward = [
      ...(x === columns[0]!.first ? [-1] : []),
      ...(x === columns.at(-1)!.last ? [1] : []),
      ...(y === rows[0]!.first ? [-width] : []),
      ...(y === rows.at(-1)!.last ? [width] : []),
    ];
    return outward.flatMap((step) => {
      const cap = cell + step;
      const clear =
        !anchorCells.has(cell) &&
        tiles[cap] === rock &&
        tiles[cap + step] === rock &&
        cardinalCells(source, cap).filter(open).length === 1;
      return clear ? [{ cell, cap, position: point(cap) }] : [];
    });
  });
  const blocked: typeof caps = [];
  const caveIns = rng.int(2, 3);
  for (const cap of rng.shuffle(caps)) {
    if (
      blocked.every(
        ({ position }) =>
          chebyshevDistance(cap.position, position) >= Math.floor(Math.min(width, height) / 5),
      )
    ) {
      keep.add(cap.cell);
      blocked.push(cap);
      if (blocked.length === caveIns) {
        break;
      }
    }
  }
  const isRedundant = (cell: number) =>
    tiles[cell] === floor &&
    rooms[cell]! < 0 &&
    !keep.has(cell) &&
    cardinalCells(source, cell).filter(open).length <= 1;
  const endsToPrune = [...tiles.keys()].filter(isRedundant);
  for (const cell of endsToPrune) {
    if (isRedundant(cell)) {
      tiles[cell] = rock;
      endsToPrune.push(...cardinalCells(source, cell));
    }
  }
  // A few shortcuts between surviving corridors make the wings easier to navigate.
  for (const cell of wingNodes) {
    if (tiles[cell] !== floor) {
      continue;
    }
    for (const shift of [1, width]) {
      const between = cell + shift;
      if (
        tiles[between] === rock &&
        tiles[cell + 2 * shift] === floor &&
        rooms[cell + 2 * shift]! < 0 &&
        !doors[between] &&
        cardinalCells(source, between).filter(open).length === 2 &&
        rng.chance(18)
      ) {
        tiles[between] = floor;
      }
    }
  }
  lineLaboratoryWalls(source, tiles, doors, margin);
  for (const { cap } of blocked) {
    tiles[cap] = terrain.caveIn;
  }
  placeLaboratoryBoundary(source, tiles, terrain.boundary);
  return { tiles, rooms, roles, doors, markers };
}
