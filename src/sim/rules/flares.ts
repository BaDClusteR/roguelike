import { distanceSquared } from "../core/geometry";
import type { Point } from "../core/geometry";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { activeDevices } from "./devices";
import { SIGHT_UNITS_PER_CELL, smokeSightCost } from "./smoke";
import { hasLineOfSight, tileAt } from "./terrain";

export function activeFlares(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  at: number,
) {
  return activeDevices(content, location, at).flatMap(({ id, position, effect, age }) => {
    if (effect.kind !== "flare") {
      return [];
    }
    const glow = Math.min(1, (effect.duration - age) / (effect.duration - effect.steady));
    return [{ id, position, radius: effect.radius * glow, glow, scary: age < effect.frightensFor }];
  });
}

export function flareLightAt(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  point: Point,
  flare: ReturnType<typeof activeFlares>[number],
  smoke: Uint8Array | undefined,
): number {
  if (distanceSquared(flare.position, point) >= flare.radius ** 2) {
    return 0;
  }
  const distance =
    Math.sqrt(distanceSquared(flare.position, point)) +
    smokeSightCost(smoke, location.width, flare.position, point) / SIGHT_UNITS_PER_CELL;
  if (
    distance >= flare.radius ||
    !hasLineOfSight(flare.position, point, (cell) => !tileAt(content, location, cell)?.transparent)
  ) {
    return 0;
  }
  return flare.glow * (1 - distance / flare.radius);
}
