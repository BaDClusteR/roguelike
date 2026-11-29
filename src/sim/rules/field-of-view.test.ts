import { expect, it } from "vitest";
import { chebyshevDistance } from "../core/geometry";
import { cellIndex, cellPoint } from "../core/grid";
import { createRngState, Rng } from "../core/rng";
import { fieldOfView } from "./field-of-view";

it("reveals a wall and casts a shadow behind it, with an expanding shadow behind a pillar", () => {
  const grid = { width: 10, height: 9 };
  const origin = { x: 2, y: 4 };
  const index = (x: number, y: number) => cellIndex({ x, y }, grid.width);
  const wall = fieldOfView(grid, origin, 8, (i) => cellPoint(i, grid.width).x === 4);
  expect(wall[index(4, 4)]).toBe(1);
  expect(wall[index(5, 4)]).toBe(0);
  expect(wall[index(8, 3)]).toBe(0);

  const pillar = fieldOfView(grid, origin, 8, (i) => i === index(4, 4));
  expect(pillar[index(4, 4)]).toBe(1);
  expect(pillar[index(5, 4)]).toBe(0);
  expect(pillar[index(8, 5)]).toBe(0);
  expect(pillar[index(8, 1)]).toBe(1);
});

it("limits visibility to a Chebyshev radius, including edge cells", () => {
  const grid = { width: 9, height: 8 };
  const origin = { x: 1, y: 2 };
  for (const radius of [0, 1, 3]) {
    const visible = fieldOfView(grid, origin, radius, () => false);
    expect([...visible]).toEqual(
      Array.from({ length: visible.length }, (_, i) =>
        Number(chebyshevDistance(origin, cellPoint(i, grid.width)) <= radius),
      ),
    );
  }
});

it("preserves symmetry between every pair of transparent cells on seeded maps", () => {
  const grid = { width: 13, height: 11 };
  const rng = new Rng(createRngState("shadowcasting-maps"));
  let pairs = 0;
  for (let map = 0; map < 12; map += 1) {
    const walls = Array.from({ length: grid.width * grid.height }, () => rng.chance(30));
    const floors = [...walls.keys()].filter((i) => !walls[i]);
    const views = floors.map((i) =>
      fieldOfView(grid, cellPoint(i, grid.width), 7, (tile) => walls[tile] === true),
    );
    for (const [from, a] of views.entries()) {
      for (const [to, b] of views.entries()) {
        const origin = floors[from];
        const target = floors[to];
        if (origin === undefined || target === undefined || a[target] !== b[origin]) {
          throw new Error(`Asymmetric pair ${origin}–${target} on seeded map ${map}.`);
        }
        pairs += 1;
      }
    }
  }
  expect(pairs).toBeGreaterThan(100_000);
});
