import type { Point } from "../core/geometry";
import type { Rng } from "../core/rng";
import type { GameEvent } from "../events/event";
import { itemWeight } from "../rules/items";
import { tileAt } from "../rules/terrain";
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
  const resistance = 8 + Math.ceil(mass / 6000);
  let dx = Math.sign(from.x - origin.x);
  let dy = Math.sign(from.y - origin.y);
  let to = from;
  let remaining = force;
  let steps = 0;
  while (remaining >= resistance && steps < maximumSteps) {
    const next = { x: to.x + dx, y: to.y + dy };
    const tile = tileAt(content, state.location, next);
    if (spatial.actorAt(next) !== undefined) {
      break;
    }
    if (!tile?.passable) {
      if (!entity.item || !tile || remaining < 2 * resistance) {
        break;
      }
      const wallX = !tileAt(content, state.location, { x: to.x + dx, y: to.y })?.passable;
      const wallY = !tileAt(content, state.location, { x: to.x, y: to.y + dy })?.passable;
      if (wallX || wallX === wallY) {
        dx = -dx;
      }
      if (wallY || wallX === wallY) {
        dy = -dy;
      }
      remaining = Math.floor(remaining / 2);
      continue;
    }
    remaining -= resistance + (tile.drag ?? 0);
    if (remaining < 0) {
      break;
    }
    to = next;
    steps += 1;
  }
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
