import type { DeepReadonly } from "../state/readonly";
import type { Entity } from "../state/state";
import type { ContentRegistry } from "../templates";
import { carryingCapacity } from "./combat";
import { inventoryWeight } from "./items";

export function carriedLoad(content: ContentRegistry, actor: DeepReadonly<Entity>) {
  const weight = inventoryWeight(content, actor);
  const capacity = carryingCapacity(content, actor);
  const level: 0 | 1 | 2 | 3 =
    weight * 100 > capacity * 90
      ? 3
      : weight * 100 > capacity * 75
        ? 2
        : weight * 100 > capacity * 55
          ? 1
          : 0;
  return { weight, capacity, level, blocked: weight > capacity };
}

export function walkingFatigue(
  content: ContentRegistry,
  actor: DeepReadonly<Entity>,
  ticks: number,
): number {
  const { level } = carriedLoad(content, actor);
  const extra = [0, 15, 30, 60][level]!;
  const awake = content.needs?.rest.awake ?? 0;
  return Math.floor((ticks * Math.max(0, -awake) * extra) / 100);
}
