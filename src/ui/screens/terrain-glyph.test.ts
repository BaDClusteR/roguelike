import { expect, it } from "vitest";
import type { ContentRegistry, TileTemplate } from "../../sim/templates";
import { terrainGlyph } from "./terrain-glyph";

it("draws isolated walls, corners and junctions with the corresponding box glyphs", () => {
  const wall: TileTemplate = {
    id: "tile.wall",
    passable: false,
    transparent: false,
    wallStyle: "double",
  };
  const content: ContentRegistry = {
    tiles: [{ id: "tile.floor", passable: true, transparent: true }, wall],
    creatures: {},
  };
  const layout = (rows: string[]) => ({
    width: rows[0]!.length,
    height: rows.length,
    tiles: Uint16Array.from([...rows.join("")], (ch) => Number(ch === "#")),
  });

  expect(
    terrainGlyph(content, layout(["@..", ".#.", "..."]), { x: 1, y: 1 }, wall, () => true),
  ).toBe("■");
  const crossing = layout(["@#.", "###", ".#."]);
  expect(terrainGlyph(content, crossing, { x: 1, y: 1 }, wall, () => true)).toBe("╬");
  expect(
    terrainGlyph(content, crossing, { x: 1, y: 1 }, wall, ({ x, y }) => x >= 1 && y >= 1),
  ).toBe("╔");
  const strip = layout([".##.", ".##.", ".##."]);
  expect(terrainGlyph(content, strip, { x: 1, y: 1 }, wall, () => true)).toBe("╠");
  expect(terrainGlyph(content, strip, { x: 2, y: 1 }, wall, () => true)).toBe("╣");
  expect(terrainGlyph(content, strip, { x: 1, y: 1 }, wall, ({ x }) => x <= 1)).toBe("║");
});
