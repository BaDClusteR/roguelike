import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { asciiStart } from "../sim/testing/scenario";
import { wallBehind, wallByDoor, wallSide } from "./wall-mounts";

const legend = {
  "#": { tile: 1 },
  ".": { tile: 0 },
  "+": { tile: 7 },
  "@": { tile: 0, creature: "creature.courier", player: true },
} as const;

function place(rows: string[], doors: { x: number; y: number }[] = []) {
  const { location } = asciiStart(rows, legend);
  location.doors = Object.fromEntries(
    doors.map(({ x, y }) => [y * location.width + x, { open: false, closedTile: 7, openTile: 8 }]),
  );
  return location;
}

it("hangs things on a straight wall and leaves the open ones alone", () => {
  const room = place(["######", "#....#", "#.@..#", "#....#", "######"]);
  expect(wallBehind(depotContent, room, { x: 2, y: 1 })).toEqual({
    point: { x: 2, y: 0 },
    side: "south",
  });
  expect(wallBehind(depotContent, room, { x: 4, y: 2 })).toEqual({
    point: { x: 5, y: 2 },
    side: "west",
  });
  expect(wallBehind(depotContent, room, { x: 3, y: 2 })).toBeUndefined();
  expect(wallSide(depotContent, room, { x: 1, y: 2 })).toBe("west");
  expect(wallSide(depotContent, room, { x: 3, y: 2 })).toBeUndefined();
});

it("puts the lock beside its door, on the side of the hero and away from other doors", () => {
  const doors = [
    { x: 3, y: 2 },
    { x: 5, y: 2 },
  ];
  const rooms = place(["#########", "#...@...#", "###+#+###", "#.......#", "#########"], doors);
  const beside = (eye: { x: number; y: number }, taken: (cell: number) => boolean = () => false) =>
    wallByDoor(depotContent, rooms, doors[0]!, eye, taken);
  expect(beside({ x: 4, y: 1 })).toEqual({ point: { x: 2, y: 2 }, side: "north" });
  expect(beside({ x: 4, y: 3 })).toEqual({ point: { x: 2, y: 2 }, side: "south" });
  expect(beside({ x: 4, y: 1 }, (cell) => cell === 2 * 9 + 2)?.point).toEqual({ x: 4, y: 2 });
});
