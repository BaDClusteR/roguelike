import { CELL_FACES, step } from "../sim/core/geometry";
import type { CellFace, Point } from "../sim/core/geometry";
import { cellIndex, isInBounds } from "../sim/core/grid";
import { doorAt, tileAt } from "../sim/rules/terrain";
import type { DeepReadonly } from "../sim/state/readonly";
import type { LocationState } from "../sim/state/state";
import type { ContentRegistry } from "../sim/templates";

/** A thing on a wall: the cell of the wall and the side of it that the thing looks to. */
export interface WallMount {
  readonly point: Point;
  readonly side: CellFace;
}

export const opposite: Readonly<Record<CellFace, CellFace>> = {
  north: "south",
  east: "west",
  south: "north",
  west: "east",
};

/** A ledge on a straight wall, towards the side the thing looks to. */
export const ledges: Readonly<Record<CellFace, string>> = {
  north: "╧",
  east: "╟",
  south: "╤",
  west: "╢",
};

/** A thing as thick as half a cell. */
export const halves: Readonly<Record<CellFace, string>> = {
  north: "▀",
  east: "▐",
  south: "▄",
  west: "▌",
};

type Place = DeepReadonly<LocationState>;

function isWall(content: ContentRegistry, location: Place, point: Point): boolean {
  return (
    isInBounds(location, point) &&
    tileAt(content, location, point)?.wallStyle === "double" &&
    !doorAt(location, point)
  );
}

/** Whether the wall goes straight through the cell, with nothing branching off it. */
function straight(content: ContentRegistry, location: Place, { point, side }: WallMount): boolean {
  const along = side === "north" || side === "south" ? ["east", "west"] : ["north", "south"];
  const goesOn = (face: CellFace) =>
    isWall(content, location, step(point, face)) || !!doorAt(location, step(point, face));
  return (
    isWall(content, location, point) &&
    CELL_FACES.every((face) => along.includes(face) === goesOn(face))
  );
}

/** The wall a thing in this cell hangs on. Things that stand in the open have none. */
export function wallBehind(
  content: ContentRegistry,
  location: Place,
  cell: Point,
): WallMount | undefined {
  return CELL_FACES.map((face) => ({ point: step(cell, face), side: opposite[face] })).find(
    (mount) => straight(content, location, mount),
  );
}

/** The side of a cell that leans on a wall. */
export function wallSide(
  content: ContentRegistry,
  location: Place,
  cell: Point,
): CellFace | undefined {
  return CELL_FACES.find((face) => isWall(content, location, step(cell, face)));
}

const OPEN_SIDE = 1500;
const insides = new WeakMap<object, Map<number, CellFace | null>>();

/** How many cells one can walk to from here without going through the door. */
function reach(content: ContentRegistry, location: Place, from: Point, door: Point): number {
  const seen = new Set([cellIndex(door, location.width)]);
  const queue = [from];
  let count = 0;
  while (queue.length > 0 && count < OPEN_SIDE) {
    const point = queue.pop()!;
    const cell = cellIndex(point, location.width);
    if (
      seen.has(cell) ||
      !isInBounds(location, point) ||
      (!tileAt(content, location, point)?.passable && !doorAt(location, point))
    ) {
      continue;
    }
    seen.add(cell);
    count += 1;
    for (const face of CELL_FACES) {
      queue.push(step(point, face));
    }
  }
  return count;
}

/**
 * A lock looks out of the room it keeps: of the two sides of the door, the one with less floor
 * behind it is the room. Two equal sides keep the lock on both.
 */
export function lockOutside(
  content: ContentRegistry,
  location: Place,
  door: Point,
): CellFace | undefined {
  const known = insides.get(location.tiles) ?? new Map<number, CellFace | null>();
  insides.set(location.tiles, known);
  const cell = cellIndex(door, location.width);
  const cached = known.get(cell);
  if (cached !== undefined) {
    return cached ?? undefined;
  }
  const acrossX =
    isWall(content, location, step(door, "east")) || isWall(content, location, step(door, "west"));
  const [first, second]: readonly CellFace[] = acrossX ? ["north", "south"] : ["west", "east"];
  const a = reach(content, location, step(door, first!), door);
  const b = reach(content, location, step(door, second!), door);
  const outside = a === b ? undefined : a > b ? first : second;
  known.set(cell, outside ?? null);
  return outside;
}

/** Whether the one who looks stands on the side of the door where its lock is. */
export function facesLock(
  content: ContentRegistry,
  location: Place,
  door: Point,
  eye: Point,
): boolean {
  const outside = lockOutside(content, location, door);
  if (!outside) {
    return true;
  }
  const delta = outside === "north" || outside === "south" ? eye.y - door.y : eye.x - door.x;
  return outside === "north" || outside === "west" ? delta <= 0 : delta >= 0;
}

/** The wall next to a door, on the side of the one who looks: the lock hangs there. */
export function wallByDoor(
  content: ContentRegistry,
  location: Place,
  door: Point,
  eye: Point,
  taken: (cell: number) => boolean,
): WallMount | undefined {
  const acrossX =
    isWall(content, location, step(door, "east")) || isWall(content, location, step(door, "west"));
  const side: CellFace = acrossX
    ? eye.y < door.y
      ? "north"
      : "south"
    : eye.x < door.x
      ? "west"
      : "east";
  const faces: readonly CellFace[] = acrossX ? ["east", "west"] : ["south", "north"];
  const free = faces
    .map((face) => ({ point: step(door, face), side }))
    .filter(
      (mount) =>
        straight(content, location, mount) && !taken(cellIndex(mount.point, location.width)),
    );
  // Between two doors it would be unclear which of them the lock belongs to.
  const own = ({ point }: WallMount) =>
    CELL_FACES.filter((face) => doorAt(location, step(point, face))).length === 1;
  return free.find(own) ?? free[0];
}
