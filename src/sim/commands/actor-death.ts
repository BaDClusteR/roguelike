import type { Point } from "../core/geometry";
import type { Combatant, GameEvent } from "../events/event";
import { placeItem } from "../rules/items";
import type { SpatialIndex } from "../state/spatial-index";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";

export function combatant(entity: Entity, position: Point): Combatant {
  const identity = { id: entity.id, position: { ...position } };
  return entity.templateId ? { ...identity, templateId: entity.templateId } : identity;
}

export function removeActor(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  fallen: Combatant,
): GameEvent[] {
  const actor = fallen.id;
  const at = state.core.time;
  const items = state.location.entities[actor]?.inventory?.items ?? [];
  delete state.location.entities[actor];
  spatial.remove(fallen.position);
  for (const item of items) {
    placeItem(content, state.location, fallen.position, item);
  }
  const events: GameEvent[] = [{ type: "actorDied", actor, at, fallen }];
  if (actor === state.core.playerId) {
    events.push({ type: "playerDied", actor, at });
  }
  return events;
}
