import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createState } from "../sim/state/create-state";
import { asciiStart } from "../sim/testing/scenario";
import { buildMinimap } from "./minimap";

const legend = {
  "@": { tile: 0, player: true, creature: "creature.courier" },
  ".": { tile: 0 },
  "#": { tile: 1 },
  c: { tile: 0, creature: "creature.companionFighter" },
  r: { tile: 0, creature: "creature.rat" },
} as const;

it.each([
  [200, 100, 80, 25, 2, 3],
  [200, 100, 160, 50, 2, 2],
  [200, 100, 80, 25, 1, 5],
  [200, 100, 160, 50, 1, 3],
  [40, 20, 80, 25, 2, 1],
])("fits %i × %i into %i × %i at density %i with scale %i", (w, h, cols, rows, density, scale) => {
  const map = Array.from({ length: h }, (_, y) =>
    y === 0 ? `@${".".repeat(w - 1)}` : ".".repeat(w),
  );
  const state = createState(depotContent, "minimap", asciiStart(map, legend));
  state.location.explored.fill(1);
  const result = buildMinimap(state, depotContent, cols - 2, (rows - 3) * density);
  expect(result).toMatchObject({
    scale,
    width: Math.ceil(w / scale),
    height: Math.ceil(h / scale),
  });
  expect(result.pixels[0]?.color).toBe("hero");
  expect(result.pixels.at(-1)?.color).toBe("floor");
});

it("uses terrain memory, with priority for the hero, companions and explored exits", () => {
  const state = createState(
    depotContent,
    "minimap-priority",
    asciiStart(["@.c...#..r", "##.###.#.."], legend),
  );
  const { location } = state;
  location.entities[2]!.companion = { leaderId: 1 };
  location.explored.fill(1);
  location.explored.fill(0, 8, 10);
  location.explored.fill(0, 18, 20);
  location.rememberedTiles = location.tiles.slice();
  location.rememberedTiles[7] = 7;
  location.exits = Object.fromEntries(
    [1, 3, 5, 8].map((x) => [
      x,
      {
        kind: "down",
        position: { x, y: 0 },
        destination: "location.cave.2",
        arrival: { x: 1, y: 1 },
      },
    ]),
  );
  const result = buildMinimap(state, depotContent, 5, 2);
  expect(result.pixels.map((pixel) => pixel?.color)).toEqual([
    "hero",
    "ok",
    "warn",
    "door",
    undefined,
  ]);
  expect(result.pixels[2]?.labelKey).toBe("location.cave.2.name");
  expect(result.pixels[3]?.labelKey).toBe("tile.closedDoor.name");
});
