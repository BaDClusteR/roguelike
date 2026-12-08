import type { GridSize } from "../core/grid";
import type { Point } from "../core/geometry";
import { createRngState, deriveSeed, Rng } from "../core/rng";
import type { ContentRegistry } from "../templates";
import type { LocationDefinition } from "./world";

export function sizeLocations(
  content: ContentRegistry,
  definitions: readonly LocationDefinition[],
  seed: string,
): readonly LocationDefinition[] {
  const layouts = new Map<string, { from: GridSize; to: GridSize }>();
  for (const { id, source } of definitions) {
    if (source.kind !== "facility") {
      continue;
    }
    const range = content.generationThemes?.[source.theme]?.laboratorySize;
    if (range) {
      const rng = new Rng(createRngState(deriveSeed(seed, id, "dimensions")));
      layouts.set(id, {
        from: source,
        to: { width: rng.int(range.min, range.max), height: rng.int(range.min, range.max) },
      });
    }
  }
  const anchor = (id: string, point: Point): Point => {
    const layout = layouts.get(id);
    if (!layout) {
      return point;
    }
    const { from, to } = layout;
    return {
      x: point.x * 2 > from.width ? point.x + to.width - from.width : point.x,
      y: point.y * 2 > from.height ? point.y + to.height - from.height : point.y,
    };
  };
  return definitions.map((definition) => {
    const { id, source, entry, exits } = definition;
    const size = layouts.get(id)?.to;
    if (!size && !exits.some(({ destination }) => layouts.has(destination))) {
      return definition;
    }
    return {
      ...definition,
      source: size ? { ...source, ...size } : source,
      entry: anchor(id, entry),
      exits: exits.map((exit) => ({
        ...exit,
        position: anchor(id, exit.position),
        arrival: anchor(exit.destination, exit.arrival),
      })),
    };
  });
}
