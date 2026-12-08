import { expect, it } from "vitest";
import { cellIndex, cellPoint, neighbors } from "../../core/grid";
import { createRngState, Rng } from "../../core/rng";
import { distanceMap } from "../../rules/pathfinding";
import { generateFacilityRoomMazes } from "./facility-room-mazes";
import { cardinalCells, reachableCells } from "./sections";

const terrain = { caveIn: 4, boundary: 5, rockBorder: 3, guardDistance: { min: 15, max: 50 } };
const guard = { role: "guard", plan: [".......", "..L....", ".......", "....L..", "......."] };
const storage = { role: "storage", plan: ["......", ".B..T.", "......", "..L...", "......"] };

it.each([100, 115, 130, 150])(
  "connects room-dense laboratory wings on %i-square floors",
  (size) => {
    const grid = {
      kind: "facility",
      layout: "laboratory",
      theme: "research",
      depth: 1,
      width: size,
      height: size,
      floor: 0,
      wall: 1,
      bedrock: 2,
      door: { closedTile: 3, openTile: 0 },
      population: [],
    } as const;
    const entry = { x: 5, y: 6 };
    const exits = [entry, { x: 5, y: size - 7 }, { x: 9, y: 6 }];
    const make = (seed: string) =>
      generateFacilityRoomMazes(
        grid,
        exits,
        [storage],
        guard,
        new Rng(createRngState(seed)),
        terrain,
      );
    const footprints = new Set<string>();
    for (let seed = 0; seed < 12; seed += 1) {
      const { doors, tiles, rooms } = make(String(seed));
      const open = (cell: number) => tiles[cell] === grid.floor || doors[cell] !== undefined;
      const reached = reachableCells(grid, entry, open);
      expect(reached.size).toBe(tiles.filter((_, cell) => open(cell)).length);
      expect(exits.every((point) => reached.has(cellIndex(point, size)))).toBe(true);
      expect(rooms.filter((room) => room >= 0).length / reached.size).toBeGreaterThan(0.67);
      const caveIns = [...tiles.keys()].filter((cell) => tiles[cell] === terrain.caveIn);
      expect(caveIns.length).toBeGreaterThanOrEqual(2);
      expect(caveIns.length).toBeLessThanOrEqual(3);
      expect(caveIns.every((cell) => cardinalCells(grid, cell).filter(open).length === 1)).toBe(
        true,
      );
      for (const cell of reached) {
        const point = cellPoint(cell, size);
        expect(
          neighbors(grid, point).every((next) => tiles[cellIndex(next, size)] !== grid.bedrock),
        ).toBe(true);
      }
      for (const [cell] of Object.entries(doors)) {
        const adjacent = cardinalCells(grid, Number(cell)).filter(open);
        expect(adjacent).toHaveLength(2);
        expect(adjacent.filter((next) => rooms[next]! >= 0)).toHaveLength(1);
      }
      const post = Object.keys(doors)
        .map(Number)
        .find((cell) => cardinalCells(grid, cell).some((next) => rooms[next] === 0))!;
      const length = distanceMap(grid, entry, (point) => open(cellIndex(point, size)), 75).get(
        post,
      )!;
      expect(length).toBeGreaterThanOrEqual(15);
      expect(length).toBeLessThanOrEqual(50);
      footprints.add(tiles.join(","));
    }
    expect(footprints.size).toBe(12);
    expect(make("same")).toEqual(make("same"));
  },
);
