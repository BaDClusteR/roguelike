import type { Point } from "../sim/core/geometry";
import type { GridSize } from "../sim/core/grid";
import type { PointerCell } from "../ui/terminal";
import type { Rect } from "../ui/widgets/box";
import { contains } from "../ui/widgets/box";

export function dungeonProjection(
  viewport: Rect,
  floor: GridSize,
  fit: boolean,
  center: Point,
  halfBlocks: boolean,
) {
  const density = fit && halfBlocks ? 2 : 1;
  const scale = fit
    ? Math.max(1, floor.width / viewport.width, floor.height / (viewport.height * density))
    : 1;
  const width = fit ? floor.width : Math.min(floor.width, viewport.width);
  const height = fit ? floor.height : Math.min(floor.height, viewport.height);
  const pixels = { width: Math.floor(width / scale), height: Math.floor(height / scale) };
  const mapRows = Math.ceil(pixels.height / density);
  const area = {
    x: viewport.x + Math.floor((viewport.width - pixels.width) / 2),
    y: viewport.y + Math.floor((viewport.height - mapRows) / 2),
    width: pixels.width,
    height: mapRows,
  };
  const origin = {
    x: Math.max(0, Math.min(floor.width - width, center.x - Math.floor(width / 2))),
    y: Math.max(0, Math.min(floor.height - height, center.y - Math.floor(height / 2))),
  };
  return {
    area,
    density,
    pixels,
    center: { x: origin.x + Math.floor(width / 2), y: origin.y + Math.floor(height / 2) },
    toPixel(point: Point): Point {
      return {
        x: Math.floor(((point.x - origin.x) * pixels.width) / width),
        y: Math.floor(((point.y - origin.y) * pixels.height) / height),
      };
    },
    toPixelUnder(pointer: PointerCell): Point | undefined {
      const point = {
        x: pointer.x - area.x,
        y: (pointer.y - area.y) * density + Number(density === 2 && !!pointer.lowerHalf),
      };
      if (contains(area, pointer) && point.y < pixels.height) {
        return point;
      }
    },
    bounds(pixel: Point) {
      return {
        left: origin.x + Math.ceil((pixel.x * width) / pixels.width),
        right: origin.x + Math.ceil(((pixel.x + 1) * width) / pixels.width),
        top: origin.y + Math.ceil((pixel.y * height) / pixels.height),
        bottom: origin.y + Math.ceil(((pixel.y + 1) * height) / pixels.height),
      };
    },
  };
}
