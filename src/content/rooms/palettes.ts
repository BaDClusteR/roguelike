import type { Point } from "../../sim/core/geometry";
import type { GridSize } from "../../sim/core/grid";
import type { LocationId } from "../../sim/core/ids";

type PaletteRoom = Point & GridSize & { readonly palette: "amber" };

const rooms: Readonly<Partial<Record<LocationId, readonly PaletteRoom[]>>> = {
  "location.depot": [{ x: 12, y: 31, width: 20, height: 18, palette: "amber" }],
};

export function roomPaletteAt(location: LocationId, point: Point | undefined) {
  if (point) {
    return rooms[location]?.find(
      ({ x, y, width, height }) =>
        point.x >= x && point.x < x + width && point.y >= y && point.y < y + height,
    )?.palette;
  }
}
