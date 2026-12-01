import { distanceSquared } from "../core/geometry";
import type { Point } from "../core/geometry";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { hasLineOfSight, tileAt } from "./terrain";

type Terrain = DeepReadonly<Pick<LocationState, "width" | "height" | "tiles">>;

export function blastRings(
  content: ContentRegistry,
  terrain: Terrain,
  center: Point,
  radius: number,
): Point[][] {
  const rings = Array.from(
    { length: Math.min(radius, terrain.width + terrain.height - 2) + 1 },
    (): Point[] => [],
  );
  for (
    let y = Math.max(0, center.y - radius);
    y <= Math.min(terrain.height - 1, center.y + radius);
    y += 1
  ) {
    for (
      let x = Math.max(0, center.x - radius);
      x <= Math.min(terrain.width - 1, center.x + radius);
      x += 1
    ) {
      const point = { x, y };
      const squared = distanceSquared(center, point);
      if (
        squared > radius * radius ||
        !hasLineOfSight(
          center,
          point,
          (cell) => tileAt(content, terrain, cell)?.transparent !== true,
        )
      ) {
        continue;
      }
      let ring = 0;
      while (ring * ring < squared) {
        ring += 1;
      }
      rings[ring]!.push(point);
    }
  }
  return rings;
}

export function blastDamage(
  base: number,
  distance: number,
  radius: number,
  edgePercent: number,
): number {
  return radius === 0
    ? base
    : Math.round((base * (100 - ((100 - edgePercent) * distance) / radius)) / 100);
}
