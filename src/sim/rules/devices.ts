import { bresenhamLine, chebyshevDistance } from "../core/geometry";
import type { Point } from "../core/geometry";
import type { DeepReadonly } from "../state/readonly";
import type { ItemInstance, ItemTemplateId } from "../state/items";
import type { Entity, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { effectiveStats } from "./combat";
import { itemWeight } from "./items";
import { impulsePath, impulseResistance } from "./impulse";
import { leanPast } from "./line-of-fire";
import { tileAt } from "./terrain";

export type DeviceEffect =
  | { readonly kind: "noise"; readonly loudness: number }
  | { readonly kind: "blast"; readonly duration: number }
  /** Waits where it fell until someone steps on it. */
  | { readonly kind: "mine" }
  | {
      readonly kind: "smoke";
      readonly duration: number;
      readonly radius: number;
      readonly growth: number;
    }
  | {
      readonly kind: "flare";
      readonly duration: number;
      readonly radius: number;
      readonly steady: number;
      readonly frightensFor: number;
      readonly spent: ItemTemplateId;
    };

export interface Throwable {
  readonly range: number;
  readonly effect: DeviceEffect;
}

export interface DeployedDevice {
  readonly templateId: ItemTemplateId;
  readonly position: Point;
  readonly startedAt: number;
}

export function throwRange(
  content: ContentRegistry,
  actor: DeepReadonly<Entity>,
  item: Readonly<ItemInstance>,
): number {
  const strength = Math.max(0, effectiveStats(content, actor).strength);
  const mass = itemWeight(content, { ...item, count: 1 });
  const limit = content.items?.[item.templateId]?.throwable?.range ?? 24;
  return Math.max(1, Math.min(limit, Math.floor((strength * 1600) / (800 + mass))));
}

export function throwPath(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  from: Point,
  target: Point,
  item: Readonly<ItemInstance>,
): Point[] {
  const resistance = impulseResistance(itemWeight(content, { ...item, count: 1 }));
  const flight = (start: Point) =>
    impulsePath(
      content,
      location,
      start,
      { x: target.x - start.x, y: target.y - start.y },
      chebyshevDistance(start, target) * resistance,
      resistance,
      { bounce: true },
    );
  // Thrown from behind a corner, the hand goes out past it.
  const [, corner, next] = bresenhamLine(from, target);
  const open = (point: Point) => {
    const tile = tileAt(content, location, point);
    return !!tile?.passable && !!tile.transparent;
  };
  const lean =
    corner && next && !tileAt(content, location, corner)?.passable
      ? leanPast(from, corner, next, open)
      : undefined;
  return lean ? [from, ...flight(lean)] : flight(from);
}

export function activeDevices(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  at: number,
) {
  return Object.entries(location.devices ?? {}).flatMap(([id, device]) => {
    const effect = content.items?.[device.templateId]?.throwable?.effect;
    const age = at - device.startedAt;
    return effect &&
      effect.kind !== "blast" &&
      effect.kind !== "noise" &&
      effect.kind !== "mine" &&
      age >= 0 &&
      age < effect.duration
      ? [{ ...device, id: Number(id), effect, age }]
      : [];
  });
}
