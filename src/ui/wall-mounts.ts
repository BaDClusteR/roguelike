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
