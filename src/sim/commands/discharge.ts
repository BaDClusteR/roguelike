import type { Point } from "../core/geometry";
import { cellIndex, neighbors } from "../core/grid";
import type { EffectId } from "../state/effects";
import type { GameEvent } from "../events/event";
import { tileAt } from "../rules/terrain";
import type { SpatialIndex } from "../state/spatial-index";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { powered } from "../world/facility";
import type { ActionObserver } from "./blast";
import { applyEffect } from "./effects";
import { retaliate } from "./hostility";
import { damageTerrain } from "./terrain-damage";

/** What the fixture would strike its neighbors with if it broke now. */
export function chargeAt(
  { core, location }: GameView,
  content: ContentRegistry,
  position: Point,
): EffectId | undefined {
  const supply = location.facility?.lamps[cellIndex(position, location.width)];
  return powered(location, supply, core.world)
    ? tileAt(content, location, position)?.destructible?.discharge?.effectId
    : undefined;
}

export function discharge(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  source: Entity,
  position: Point,
  effectId: EffectId,
  present?: ActionObserver,
): GameEvent[] {
  const { location, core } = state;
  const cells = [...neighbors(location, position)].filter(
    (point) => tileAt(content, location, point)?.passable,
  );
  present?.(location, { kind: "discharge", center: position, cells });
  const events: GameEvent[] = [
    {
      type: "electricDischarge",
      actor: source.id,
      at: core.time,
      position: { ...position },
      cells,
    },
  ];
  for (const point of cells) {
    const id = spatial.actorAt(point);
    const target = id === undefined ? undefined : location.entities[id];
    if (!target?.health || target.health.hp <= 0 || target.invulnerable) {
      continue;
    }
    if (target.id !== source.id) {
      retaliate(state, content, source, target);
    }
    events.push(...applyEffect(state, content, target, effectId, { sourceId: source.id }));
  }
  return events;
}

/** A shot at something that stops bullets but does not outlive them. */
export function strikeFixture(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  source: Entity,
  position: Point,
  amount: number,
  present?: ActionObserver,
): GameEvent[] {
  const nameKey = tileAt(content, state.location, position)?.nameKey;
  if (!nameKey) {
    return [];
  }
  const charged = chargeAt(state, content, position);
  const destroyed = damageTerrain(state, content, source.id, position, amount);
  const hit: GameEvent = {
    type: "fixtureStruck",
    actor: source.id,
    at: state.core.time,
    position: { ...position },
    nameKey,
    broken: !!destroyed,
  };
  if (!destroyed) {
    return [hit];
  }
  return [
    hit,
    destroyed,
    ...(charged ? discharge(state, content, spatial, source, position, charged, present) : []),
  ];
}
