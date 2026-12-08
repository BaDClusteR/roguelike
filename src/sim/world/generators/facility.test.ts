import { expect, it } from "vitest";
import { cellIndex, cellPoint } from "../../core/grid";
import { createRngState, Rng } from "../../core/rng";
import { generateFacility } from "./facility";

it("builds complete room corners while leaving the surrounding ground as bedrock", () => {
  const source = {
    kind: "facility",
    layout: "laboratory",
    theme: "test",
    depth: 1,
    width: 49,
    height: 47,
    floor: 0,
    wall: 1,
    bedrock: 2,
    door: { openTile: 0, closedTile: 3 },
    population: [],
  } as const;
  const { tiles, rooms } = generateFacility(
    source,
    [{ x: 2, y: 2 }],
    [{ role: "office", plan: Array<string>(5).fill(".....") }],
    new Rng(createRngState("corners")),
  );
  const section = [...rooms].flatMap((room, index) =>
    room === 0 ? [cellPoint(index, source.width)] : [],
  );
  const left = Math.min(...section.map(({ x }) => x));
  const right = Math.max(...section.map(({ x }) => x));
  const top = Math.min(...section.map(({ y }) => y));
  const bottom = Math.max(...section.map(({ y }) => y));
  for (const x of [left - 1, right + 1]) {
    for (const y of [top - 1, bottom + 1]) {
      expect(tiles[cellIndex({ x, y }, source.width)]).toBe(source.wall);
    }
  }
  expect(tiles[cellIndex({ x: left - 2, y: top - 2 }, source.width)]).toBe(source.bedrock);
});
