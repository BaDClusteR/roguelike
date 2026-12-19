import type { Point } from "../core/geometry";
import type { Rng } from "../core/rng";
import type { GameEvent } from "../events/event";
import { itemWeight } from "../rules/items";
import { impulsePath, impulseResistance } from "../rules/impulse";
import { solidAt } from "../rules/terrain";
import type { SpatialIndex } from "../state/spatial-index";
import type { Entity, GameView } from "../state/state";
import { creatureTemplate, DEFAULT_CREATURE_MASS } from "../templates";
import type { ContentRegistry } from "../templates";
import { leaveBloodTrail } from "./blood";

export function applyImpulse(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  entity: Entity,
  origin: Point,
  force: number,
  rng: Rng,
  maximumSteps = Infinity,
): GameEvent[] {
  const from = entity.position;
  if (!from || (from.x === origin.x && from.y === origin.y)) {
    return [];
  }
  const mass = entity.item
    ? itemWeight(content, entity.item)
    : (creatureTemplate(content, entity.templateId)?.mass ?? DEFAULT_CREATURE_MASS);
  const direction = { x: Math.sign(from.x - origin.x), y: Math.sign(from.y - origin.y) };
  const to = impulsePath(content, state.location, from, direction, force, impulseResistance(mass), {
    maximumSteps,
    bounce: !!entity.item,
    occupied: (point) =>
      spatial.actorAt(point) !== undefined || solidAt(content, state.location, point),
  }).at(-1)!;
  if (to.x === from.x && to.y === from.y) {
    return [];
  }
  entity.position = to;
  if (!entity.actor) {
    return [];
  }
  leaveBloodTrail(state, content, entity, from, rng);
  if (entity.combat) {
    delete entity.combat.aim;
    delete entity.combat.preparation;
  }
  spatial.move(entity.id, from, to);
  return [
    { type: "actorMoved", actor: entity.id, at: state.core.time, from: { ...from }, to: { ...to } },
  ];
}
