import type { Point } from "../../core/geometry";
import { chebyshevDistance } from "../../core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../../core/grid";
import type { Rng } from "../../core/rng";
import type { Door } from "../world";
import { lineFacilityWalls, orientRoom } from "./facility";
import type { FacilityParams, RoomTemplate } from "./facility";
import { carveLine } from "./layout";
import { cardinalCells } from "./sections";

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Frontage {
  readonly vertical: boolean;
  readonly line: number;
  readonly inward: 1 | -1;
}

export interface LaboratoryTerrain {
  readonly caveIn: number;
  readonly boundary: number;
  readonly rockBorder?: number;
  readonly guardDistance?: { readonly min: number; readonly max: number };
}

const MIN_LEAF = 9;
const MIN_SPLIT = 2 * MIN_LEAF + 1;
const MAX_LEAF = 27;
const MIN_BSP_SPAN = 80;

function axisPoint(vertical: boolean, normal: number, along: number): Point {
  return vertical ? { x: normal, y: along } : { x: along, y: normal };
}

export function usesLaboratoryBsp({ layout, width, height }: FacilityParams): boolean {
  // Compact laboratory definitions in existing saves use their original geometry.
  return layout === "laboratory" && Math.min(width, height) >= MIN_BSP_SPAN;
}

export function generateFacilityBsp(
  source: FacilityParams,
  anchors: readonly Point[],
  templates: readonly RoomTemplate[],
  entryRoom: RoomTemplate | undefined,
  rng: Rng,
  terrain?: LaboratoryTerrain,
) {
  const { width, height, floor, wall, bedrock, door } = source;
  if (!door) {
    throw new Error("A facility needs doors.");
  }
  const roomDoor = door;
  const solid = bedrock ?? wall;
  const tiles = new Uint16Array(width * height).fill(solid);
  const rooms = new Int32Array(tiles.length).fill(-1);
  const roles: string[] = [];
  const doors: Record<number, Door> = {};
  const markers: { cell: number; marker: string; room: number }[] = [];
  const leaves: { rect: Rect; frontage: Frontage }[] = [];
  const at = (x: number, y: number) => y * width + x;
  const start = anchors[0]!;
  const rockBorder = terrain?.rockBorder ?? 0;
  const margin = rockBorder + 2;

  function buildRoom(rect: Rect, entrance: Point, template?: RoomTemplate): void {
    const room = roles.length;
    roles.push(template?.role ?? "");
    const pattern = template?.plan;
    const marginX = pattern ? Math.floor((rect.width - pattern[0]!.length) / 2) : 0;
    const marginY = pattern ? Math.floor((rect.height - pattern.length) / 2) : 0;
    const lampX = Math.floor(rect.width / 2);
    const lampY = Math.floor(rect.height / 2);
    for (let y = 0; y < rect.height; y += 1) {
      for (let x = 0; x < rect.width; x += 1) {
        const cell = at(rect.x + x, rect.y + y);
        const marker = pattern?.[y - marginY]?.[x - marginX];
        if (marker === "#") {
          tiles[cell] = wall;
        } else {
          tiles[cell] = floor;
          rooms[cell] = room;
          if (marker && marker !== ".") {
            markers.push({ cell, marker, room });
          } else if (!pattern && x === lampX && y === lampY) {
            markers.push({ cell, marker: "L", room });
          }
        }
      }
    }
    const cell = cellIndex(entrance, width);
    tiles[cell] = roomDoor.closedTile;
    doors[cell] = { ...roomDoor, open: false };
  }

  // Reserve the post and the approach from the entrance before dividing the floor.
  const guardDistance = terrain?.guardDistance;
  const postY =
    start.y +
    (entryRoom && guardDistance
      ? rng.int(guardDistance.min, guardDistance.max)
      : rockBorder && entryRoom
        ? rng.int(4, 12)
        : 0);
  const vestibule = entryRoom && {
    x: start.x + 2,
    y: Math.max(margin, postY - 1),
    width: entryRoom.plan[0]!.length,
    height: entryRoom.plan.length,
  };
  const prefab =
    vestibule &&
    vestibule.x + vestibule.width + margin < width &&
    vestibule.y + vestibule.height + 2 + margin + MIN_SPLIT <= height &&
    postY < vestibule.y + vestibule.height &&
    anchors.every(
      ({ x, y }) =>
        x <= start.x ||
        x > vestibule.x + vestibule.width ||
        y < vestibule.y - 1 ||
        y > vestibule.y + vestibule.height,
    );
  if (prefab) {
    buildRoom(vestibule, { x: start.x + 1, y: postY }, entryRoom);
  }

  function divide(rect: Rect, frontage?: Frontage): void {
    const xSplit = rect.width >= MIN_SPLIT;
    const ySplit = rect.height >= MIN_SPLIT;
    const longest = Math.max(rect.width, rect.height);
    if ((!xSplit && !ySplit) || (frontage && longest <= MAX_LEAF && rng.chance(72))) {
      if (frontage) {
        leaves.push({ rect, frontage });
      }
      return;
    }
    const vertical =
      xSplit &&
      (!ySplit ||
        rect.width * 3 > rect.height * 4 ||
        (rect.height * 3 <= rect.width * 4 && rng.chance(50)));
    const span = vertical ? rect.width : rect.height;
    const alongSize = vertical ? rect.height : rect.width;
    const normalStart = vertical ? rect.x : rect.y;
    const alongStart = vertical ? rect.y : rect.x;
    const margin = Math.max(MIN_LEAF, Math.floor(span / 4));
    const line = normalStart + rng.int(margin, span - margin - 1);
    const from = axisPoint(vertical, line, alongStart);
    const to = axisPoint(vertical, line, alongStart + alongSize - 1);
    carveLine(tiles, width, from, to, floor);

    if (frontage) {
      const junction = axisPoint(
        vertical,
        line,
        frontage.vertical === vertical ? alongStart + rng.int(2, alongSize - 3) : frontage.line,
      );
      const parent =
        frontage.vertical === vertical
          ? axisPoint(vertical, frontage.line, vertical ? junction.y : junction.x)
          : junction;
      carveLine(tiles, width, from, junction, floor);
      carveLine(tiles, width, junction, parent, floor);
    }

    const first = line - normalStart;
    const second = span - first - 1;
    divide(vertical ? { ...rect, width: first } : { ...rect, height: first }, {
      vertical,
      line,
      inward: -1,
    });
    divide(
      vertical ? { ...rect, x: line + 1, width: second } : { ...rect, y: line + 1, height: second },
      { vertical, line, inward: 1 },
    );
  }

  const top = prefab ? vestibule.y + vestibule.height + 2 : margin;
  divide({ x: margin, y: top, width: width - 2 * margin, height: height - top - margin });
  for (const anchor of anchors) {
    let nearest: Point | undefined;
    let distance = Infinity;
    for (let cell = 0; cell < tiles.length; cell += 1) {
      if (tiles[cell] !== floor || rooms[cell]! >= 0) {
        continue;
      }
      const point = cellPoint(cell, width);
      const range = Math.abs(anchor.x - point.x) + Math.abs(anchor.y - point.y);
      if (range < distance) {
        nearest = point;
        distance = range;
      }
    }
    if (nearest) {
      const turn = { x: anchor.x, y: nearest.y };
      carveLine(tiles, width, anchor, turn, floor);
      carveLine(tiles, width, turn, nearest, floor);
    }
  }

  if (prefab && guardDistance) {
    // Keep only the western strip for the approach and fill the space alongside it.
    const side = vestibule.x + vestibule.width + 2;
    const sideEnd = top - 1;
    carveLine(tiles, width, { x: side, y: margin }, { x: side, y: sideEnd - 1 }, floor);
    const junctions = [start.y + 6, postY - 3];
    if (postY - start.y > 30) {
      junctions.push(Math.floor((start.y + postY) / 2));
    }
    for (const y of junctions) {
      carveLine(tiles, width, { x: start.x, y }, { x: side, y }, floor);
    }
    divide(
      { x: side + 1, y: margin, width: width - margin - side - 1, height: sideEnd - margin },
      { vertical: true, line: side, inward: 1 },
    );
  }

  function furnishLeaf(rect: Rect, { vertical, line, inward }: Frontage): void {
    const alongStart = vertical ? rect.y : rect.x;
    const alongSize = (vertical ? rect.height : rect.width) - 2;
    const normalSize = (vertical ? rect.width : rect.height) - 2;
    if (rng.chance(12)) {
      return;
    }
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const original = templates.length && rng.chance(52) ? rng.pick(templates) : undefined;
      const template = original && {
        ...original,
        plan: orientRoom(original.plan, rng.int(0, 3), rng.chance(50)),
      };
      const plan = template?.plan;
      const minAlong = Math.max(4, (vertical ? plan?.length : plan?.[0]?.length) ?? 0);
      const minNormal = Math.max(4, (vertical ? plan?.[0]?.length : plan?.length) ?? 0);
      if (minAlong > alongSize || minNormal > normalSize) {
        continue;
      }
      const along = rng.int(minAlong, Math.min(alongSize, 13));
      const normal = rng.int(minNormal, Math.min(normalSize, 11));
      const near = line + (inward === 1 ? 2 : -normal - 1);
      const offset = alongStart + rng.int(1, alongSize - along + 1);
      const origin = axisPoint(vertical, near, offset);
      const room = {
        ...origin,
        width: vertical ? normal : along,
        height: vertical ? along : normal,
      };
      let clear = true;
      for (let y = room.y - 1; y <= room.y + room.height && clear; y += 1) {
        for (let x = room.x - 1; x <= room.x + room.width; x += 1) {
          if (!isInBounds(source, { x, y }) || tiles[at(x, y)] !== solid || doors[at(x, y)]) {
            clear = false;
            break;
          }
        }
      }
      if (clear) {
        const entrance = axisPoint(vertical, line + inward, offset + rng.int(1, along - 2));
        buildRoom(room, entrance, template);
        return;
      }
    }
  }
  for (const { rect, frontage } of leaves) {
    furnishLeaf(rect, frontage);
  }

  if (terrain) {
    lineLaboratoryWalls(source, tiles, doors, margin);
    widenPassages(source, tiles, rooms, doors);
    lineLaboratoryWalls(source, tiles, doors, margin);
    finishLaboratoryTerrain(source, tiles, rooms, doors, anchors, terrain, rng);
  } else {
    lineFacilityWalls(source, tiles, rooms, doors);
    retainBedrockInNarrowGaps(source, tiles, rooms, doors);
  }
  return { tiles, rooms, roles, doors, markers };
}

export function lineLaboratoryWalls(
  { width, height, floor, wall, bedrock }: FacilityParams,
  tiles: Uint16Array,
  doors: Readonly<Record<number, Door>>,
  margin: number,
): void {
  if (bedrock === undefined || bedrock === wall) {
    return;
  }
  const adjacent = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  for (let y = margin; y < height - margin; y += 1) {
    for (let x = margin; x < width - margin; x += 1) {
      const cell = y * width + x;
      if (tiles[cell] === floor || doors[cell]) {
        for (const offset of adjacent) {
          if (tiles[cell + offset] === bedrock) {
            tiles[cell + offset] = wall;
          }
        }
      }
    }
  }
}

function widenPassages(
  { width, height, floor, wall }: FacilityParams,
  tiles: Uint16Array,
  rooms: Int32Array,
  doors: Readonly<Record<number, Door>>,
): void {
  for (const [columns, rows, across, along] of [
    [width, height, 1, width],
    [height, width, width, 1],
  ] as const) {
    for (let column = 2; column < columns - 3; column += 1) {
      let start = 1;
      for (let row = 1; row < rows - 1; row += 1) {
        const cell = column * across + row * along;
        if (
          tiles[cell] === wall &&
          tiles[cell + across] === wall &&
          tiles[cell - across] === floor &&
          tiles[cell + 2 * across] === floor
        ) {
          continue;
        }
        if (row - start >= 3) {
          // Widen the passage up to the shared wall without adding entrances to rooms.
          for (let step = start; step < row; step += 1) {
            const near = column * across + step * along;
            const far = near + across;
            const canWiden = (inner: number, outer: number) =>
              rooms[outer]! < 0 &&
              rooms[inner - along]! < 0 &&
              rooms[inner + along]! < 0 &&
              !doors[inner - along] &&
              !doors[inner + along];
            if (canWiden(near, near - across)) {
              tiles[near] = floor;
            } else if (canWiden(far, far + across)) {
              tiles[far] = floor;
            }
          }
        }
        start = row + 1;
      }
    }
  }
}

export function finishLaboratoryTerrain(
  source: FacilityParams,
  tiles: Uint16Array,
  rooms: Int32Array,
  doors: Readonly<Record<number, Door>>,
  anchors: readonly Point[],
  { caveIn, boundary, rockBorder = 0 }: LaboratoryTerrain,
  rng: Rng,
): void {
  const { width, height, floor, wall, bedrock } = source;
  const margin = rockBorder + 2;
  const candidates: Point[] = [];
  const reserved = new Set(anchors.map((point) => cellIndex(point, width)));
  const open = (cell: number) => tiles[cell] === floor || doors[cell] !== undefined;
  for (let y = margin; y < height - margin; y += 1) {
    for (let x = margin; x < width - margin; x += 1) {
      const cell = y * width + x;
      if (tiles[cell] !== floor || rooms[cell]! >= 0 || reserved.has(cell)) {
        continue;
      }
      const exits = cardinalCells(source, cell).filter(open);
      if (exits.length !== 1 || tiles[exits[0]!] !== floor || rooms[exits[0]!]! >= 0) {
        continue;
      }
      const direction = cell - exits[0]!;
      const cap = cell + direction;
      if (
        tiles[cap] === wall &&
        tiles[cap + direction] === bedrock &&
        cardinalCells(source, cap).filter(open).length === 1
      ) {
        if (rockBorder === 0) {
          tiles[cap] = caveIn;
        } else {
          // Prefer the ends of passages pointing toward the perimeter.
          const outward = cellPoint(cap, width);
          const edgeDistance =
            outward.x > x
              ? width - 1 - outward.x
              : outward.x < x
                ? outward.x
                : outward.y > y
                  ? height - 1 - outward.y
                  : outward.y;
          if (edgeDistance <= margin + 3) {
            candidates.push(outward);
          }
        }
      }
    }
  }
  if (rockBorder > 0) {
    const remaining = rng.shuffle(candidates);
    const chosen: Point[] = [];
    const count = rng.int(2, 3);
    const spacing = Math.floor(Math.min(width, height) / 5);
    while (chosen.length < count && remaining.length) {
      const separation = (point: Point) =>
        Math.min(...chosen.map((other) => chebyshevDistance(point, other)));
      const farthest = remaining.reduce(
        (best, point, index) => (separation(point) > separation(remaining[best]!) ? index : best),
        0,
      );
      const [point] = remaining.splice(farthest, 1);
      if (separation(point!) < spacing) {
        break;
      }
      chosen.push(point!);
      tiles[cellIndex(point!, width)] = caveIn;
    }
  }
  placeLaboratoryBoundary(source, tiles, boundary);
}

export function placeLaboratoryBoundary(
  { width, height }: FacilityParams,
  tiles: Uint16Array,
  boundary: number,
): void {
  tiles.fill(boundary, 0, width);
  tiles.fill(boundary, tiles.length - width);
  for (let y = 1; y < height - 1; y += 1) {
    tiles[y * width] = boundary;
    tiles[(y + 1) * width - 1] = boundary;
  }
}

function retainBedrockInNarrowGaps(
  { width, height, floor, wall, bedrock }: FacilityParams,
  tiles: Uint16Array,
  rooms: Int32Array,
  doors: Readonly<Record<number, Door>>,
): void {
  if (bedrock === undefined || bedrock === wall) {
    return;
  }
  const rock = bedrock;

  function trimStrips(across: number, along: number, span: number, length: number): void {
    for (let offset = 1; offset < span - 2; offset += 1) {
      let start = 0;
      let nearRoom = 0;
      let farRoom = 0;
      for (let position = 1; position < length; position += 1) {
        const cell = offset * across + position * along;
        const pairedWalls =
          position < length - 1 &&
          tiles[cell] === wall &&
          tiles[cell + across] === wall &&
          tiles[cell - across] === floor &&
          tiles[cell + 2 * across] === floor &&
          !doors[cell - along] &&
          !doors[cell + along] &&
          !doors[cell + across - along] &&
          !doors[cell + across + along];
        if (pairedWalls) {
          start ||= position;
          nearRoom += Number(rooms[cell - across]! >= 0);
          farRoom += Number(rooms[cell + 2 * across]! >= 0);
        } else if (start) {
          // Keep the room's finished wall and leave the opposite side as exposed rock.
          // Corners and small pillars stay as built.
          if (position - start >= 3) {
            const row = (offset + Number(nearRoom >= farRoom)) * across;
            for (let index = start; index < position; index += 1) {
              tiles[row + index * along] = rock;
            }
          }
          start = nearRoom = farRoom = 0;
        }
      }
    }
  }

  trimStrips(1, width, width, height);
  trimStrips(width, 1, height, width);
}
