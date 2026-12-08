import { expect, it } from "vitest";
import { createRngState, Rng } from "../../core/rng";
import { cellIndex, cellPoint, neighbors } from "../../core/grid";
import { generateFacilityBsp, usesLaboratoryBsp } from "./facility-bsp";
import { cardinalCells, reachableCells } from "./sections";

const laboratory = {
  kind: "facility",
  layout: "laboratory",
  theme: "research",
  depth: 1,
  width: 150,
  height: 150,
  floor: 0,
  wall: 1,
  bedrock: 2,
  door: { closedTile: 3, openTile: 0 },
  population: [],
} as const;
const terrain = { caveIn: 4, boundary: 5, rockBorder: 3, guardDistance: { min: 15, max: 50 } };
const margin = terrain.rockBorder + 2;

function longestDoubleWall(tiles: Uint16Array, width: number, height: number): number {
  let longest = 0;
  for (const [columns, rows, across, along] of [
    [width, height, 1, width],
    [height, width, width, 1],
  ] as const) {
    for (let column = 1; column < columns - 2; column += 1) {
      let run = 0;
      for (let row = 1; row < rows - 1; row += 1) {
        const cell = column * across + row * along;
        const crossSection = [-1, 0, 1, 2].map((distance) => tiles[cell + across * distance]);
        run =
          crossSection[0] === laboratory.floor &&
          crossSection[1] === laboratory.wall &&
          crossSection[2] === laboratory.wall &&
          crossSection[3] === laboratory.floor
            ? run + 1
            : 0;
        longest = Math.max(longest, run);
      }
    }
  }
  return longest;
}

it.each([100, 150, 200])(
  "generates varied square layouts of size %i with a protected perimeter and a nearby guard post",
  (size) => {
    const source = { ...laboratory, width: size, height: size };
    const entry = { x: margin, y: margin + 1 };
    const descent = { x: margin, y: size - margin - 2 };
    const guard = { role: "guard", plan: [".....", "..L..", "....."] };
    const room = { role: "storage", plan: [".....", ".T.L.", ".#...", "....."] };
    const first = (seed: string) =>
      generateFacilityBsp(
        source,
        [entry, descent],
        [room],
        guard,
        new Rng(createRngState(seed)),
        terrain,
      );
    const axes = new Set<string>();
    const junctions = new Set<string>();
    const guardDistances = new Set<number>();
    const caveCounts = new Set<number>();
    for (let index = 0; index < 12; index += 1) {
      const layout = first(String(index));
      const { tiles, doors, rooms, roles } = layout;
      const open = (cell: number) => tiles[cell] === source.floor || doors[cell] !== undefined;
      const reached = reachableCells(source, entry, open);
      expect(tiles.every((_, cell) => open(cell) === reached.has(cell))).toBe(true);
      expect(longestDoubleWall(tiles, size, size), `seed ${index}`).toBeLessThan(3);
      const blockedEnds: ReturnType<typeof cellPoint>[] = [];
      for (let cell = 0; cell < tiles.length; cell += 1) {
        const point = cellPoint(cell, size);
        const edgeDistance = Math.min(point.x, point.y, size - 1 - point.x, size - 1 - point.y);
        if (edgeDistance === 0) {
          expect(tiles[cell]).toBe(terrain.boundary);
        } else if (edgeDistance <= terrain.rockBorder) {
          expect(tiles[cell]).toBe(source.bedrock);
        } else if (tiles[cell] === terrain.caveIn) {
          expect(edgeDistance).toBeLessThanOrEqual(margin + 3);
          expect(cardinalCells(source, cell).filter(open)).toHaveLength(1);
          for (const other of blockedEnds) {
            expect(
              Math.abs(point.x - other.x) + Math.abs(point.y - other.y),
            ).toBeGreaterThanOrEqual(Math.floor(size / 5));
          }
          blockedEnds.push(point);
        } else if (open(cell)) {
          expect(
            neighbors(source, point).every((next) => {
              const tile = tiles[cellIndex(next, size)];
              return tile !== source.bedrock && tile !== terrain.boundary;
            }),
            `seed ${index}, cell ${point.x},${point.y}`,
          ).toBe(true);
        }
      }
      expect(blockedEnds.length).toBeGreaterThanOrEqual(2);
      expect(blockedEnds.length).toBeLessThanOrEqual(3);
      caveCounts.add(blockedEnds.length);
      expect(reached.has(cellIndex(descent, size))).toBe(true);
      const portal = Object.keys(doors)
        .map(Number)
        .find((cell) => roles[rooms[cell + 1]!] === "guard")!;
      const post = cellPoint(portal, size);
      const distance = post.y - entry.y;
      expect(post.x).toBe(entry.x + 1);
      expect(distance).toBeGreaterThanOrEqual(15);
      expect(distance).toBeLessThanOrEqual(50);
      expect(
        Array.from(
          { length: distance + 1 },
          (_, step) => tiles[cellIndex({ x: entry.x, y: entry.y + step }, size)],
        ).every((tile) => tile === source.floor),
      ).toBe(true);
      const beforePost = Array.from({ length: distance }, (_, step) =>
        cellIndex({ x: entry.x, y: entry.y + step }, size),
      );
      const crossings = beforePost.filter((cell) => tiles[cell + 1] === source.floor);
      expect(crossings.length).toBeGreaterThanOrEqual(2);
      expect(crossings[0]! - beforePost[0]!).toBeLessThanOrEqual(6 * size);
      guardDistances.add(distance);
      expect(Object.keys(doors).length).toBeGreaterThan(Math.floor(size / 6));
      expect(
        Object.keys(doors).every(
          (cell) => cardinalCells(source, Number(cell)).filter(open).length === 2,
        ),
      ).toBe(true);
      const hallway = (cell: number) => tiles[cell] === source.floor && rooms[cell]! < 0;
      const branchCells = [...reached].filter(
        (cell) =>
          cellPoint(cell, size).y > post.y + guard.plan.length &&
          hallway(cell) &&
          cardinalCells(source, cell).filter(hallway).length > 2,
      );
      const branch = cellPoint(branchCells[0]!, size);
      junctions.add(`${branch.x},${branch.y}`);
      const span = Array.from({ length: size - 2 * margin }, (_, point) => point + margin);
      if (span.some((y) => span.every((x) => hallway(y * size + x)))) {
        axes.add("horizontal");
      }
      if (
        span.some((x) =>
          span
            .filter((y) => y > post.y + guard.plan.length + 2)
            .every((y) => hallway(y * size + x)),
        )
      ) {
        axes.add("vertical");
      }
    }
    expect(junctions.size).toBeGreaterThan(6);
    expect(guardDistances.size).toBeGreaterThan(3);
    expect(caveCounts).toEqual(new Set([2, 3]));
    expect(axes).toEqual(new Set(["horizontal", "vertical"]));
    expect(first("repeat")).toEqual(first("repeat"));
  },
);

it("keeps the ship and compact laboratory definitions on their existing layout", () => {
  expect(usesLaboratoryBsp({ ...laboratory, layout: "ship" })).toBe(false);
  expect(usesLaboratoryBsp({ ...laboratory, width: 49, height: 47 })).toBe(false);
});
