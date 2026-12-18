import { step } from "../../sim/core/geometry";
import type { Point } from "../../sim/core/geometry";
import { tileAt } from "../../sim/rules/terrain";
import type { DeepReadonly } from "../../sim/state/readonly";
import type { LocationState } from "../../sim/state/state";
import type { ContentRegistry, TileTemplate } from "../../sim/templates";

export const connections = ["north", "east", "south", "west"] as const;
/** Wall shapes by the sides they continue to: the bits follow the order of connections. */
export const doubleWalls = [
  "■",
  "║",
  "═",
  "╚",
  "║",
  "║",
  "╔",
  "╠",
  "═",
  "╝",
  "═",
  "╩",
  "╗",
  "╣",
  "╦",
  "╬",
];

export function terrainGlyph(
  content: ContentRegistry,
  location: Pick<DeepReadonly<LocationState>, "width" | "height" | "tiles">,
  point: Point,
  tile: TileTemplate,
  known: (point: Point) => boolean,
  observedTile = (point: Point) => tileAt(content, location, point),
): string | undefined {
  if (tile.wallStyle !== "double") {
    return tile.glyph?.ch;
  }

  let actual = 0;
  let discovered = 0;
  let count = 0;
  connections.forEach((direction, index) => {
    const adjacent = step(point, direction);
    if (observedTile(adjacent)?.wallStyle === "double") {
      actual |= 1 << index;
      count += 1;
      if (known(adjacent)) {
        discovered |= 1 << index;
      }
    }
  });
  return doubleWalls[count >= 3 ? discovered : actual];
}
