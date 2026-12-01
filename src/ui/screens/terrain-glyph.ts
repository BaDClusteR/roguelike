import { DIRECTIONS, step } from "../../sim/core/geometry";
import type { Point } from "../../sim/core/geometry";
import { tileAt } from "../../sim/rules/terrain";
import type { DeepReadonly } from "../../sim/state/readonly";
import type { LocationState } from "../../sim/state/state";
import type { ContentRegistry, TileTemplate } from "../../sim/templates";

const connections = ["north", "east", "south", "west"] as const;
const doubleWalls = ["", "║", "═", "╚", "║", "║", "╔", "╠", "═", "╝", "═", "╩", "╗", "╣", "╦", "╬"];

export function terrainGlyph(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  point: Point,
  tile: TileTemplate,
): string | undefined {
  if (tile.wallStyle !== "double") {
    return tile.glyph?.ch;
  }

  function bordersOpenSpace(cell: Point): boolean {
    return DIRECTIONS.some((dir) => tileAt(content, location, step(cell, dir))?.passable);
  }

  if (!bordersOpenSpace(point)) {
    return tile.glyph?.ch;
  }
  let mask = 0;
  connections.forEach((direction, index) => {
    const adjacent = step(point, direction);
    if (tileAt(content, location, adjacent)?.wallStyle === "double" && bordersOpenSpace(adjacent)) {
      mask |= 1 << index;
    }
  });
  return doubleWalls[mask] || tile.glyph?.ch;
}
