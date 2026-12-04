import { expect, it } from "vitest";
import { orientRoom } from "./facility";
import { sectionGraph } from "./sections";

it("assigns a door cell once and recognizes the only path to the descent", () => {
  const layout = ["#######", "...+...", "#######"].join("");
  const grid = { width: 7, height: 3 };
  const rooms = Int32Array.from(layout, (_, index) => (index >= 7 && index < 10 ? 0 : -1));
  const graph = sectionGraph(
    grid,
    (cell) => layout[cell] !== "#",
    new Set([10]),
    rooms,
    ["storage"],
    { x: 0, y: 1 },
    { x: 6, y: 1 },
  );
  expect(graph.sections).toMatchObject([
    { kind: "room", role: "storage", area: 3, distance: 0, exits: 1, required: true },
    { kind: "corridor", area: 4, distance: 1, exits: 1, required: true },
  ]);
  expect(graph.openings).toEqual([{ a: 0, b: 1, door: true, position: { x: 3, y: 1 } }]);
});

it("can rotate and reflect a rectangular room in eight distinct orientations", () => {
  const plan = [".....", ".LT..", ".#...", "....."];
  const orientations = new Set<string>();
  for (const reflected of [false, true]) {
    for (let turn = 0; turn < 4; turn += 1) {
      const room = orientRoom(plan, turn, reflected);
      expect(room.join("").replaceAll(".", "").split("").sort()).toEqual(["#", "L", "T"]);
      expect(room.length).toBe(turn % 2 === 0 ? 4 : 5);
      expect(room[0]).toMatch(/^\.+$/u);
      orientations.add(room.join("\n"));
    }
  }
  expect(orientations.size).toBe(8);
});
