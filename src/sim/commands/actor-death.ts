import type { Point } from "../core/geometry";
import { cellIndex, neighbors } from "../core/grid";
import type { EntityId } from "../core/ids";
import type { Rng } from "../core/rng";
import type { Combatant, GameEvent } from "../events/event";
import { placeItem } from "../rules/items";
import { tileAt } from "../rules/terrain";
import type { SpatialIndex } from "../state/spatial-index";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { recordCorpse } from "./blood";
import { victoryShare } from "../rules/combat";

export function combatant(entity: Entity, position: Point): Combatant {
  const identity = {
    id: entity.id,
    position: { ...position },
    ...(entity.tag ? { tag: entity.tag } : {}),
  };
  return entity.templateId ? { ...identity, templateId: entity.templateId } : identity;
}

export function removeActor(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  fallen: Combatant,
  rng: Rng,
  killer?: EntityId,
): GameEvent[] {
  const actor = fallen.id;
  const at = state.core.time;
  const entity = state.location.entities[actor];
  const items = entity?.inventory?.items ?? [];
  if (entity) {
    recordCorpse(state, content, entity, fallen.position);
  }
  delete state.location.entities[actor];
  spatial.remove(fallen.position);
  const { location } = state;
  if (items.length > 0) {
    const blocked = new Set<number>();
    for (const { item, position } of Object.values(location.entities)) {
      if (item && position) {
        blocked.add(cellIndex(position, location.width));
      }
    }
    for (const { position } of Object.values(location.corpses ?? {})) {
      blocked.add(cellIndex(position, location.width));
    }
    const free = neighbors(location, fallen.position).filter(
      (point) =>
        tileAt(content, location, point)?.passable &&
        spatial.actorAt(point) === undefined &&
        !blocked.has(cellIndex(point, location.width)),
    );
    for (const item of items) {
      const point = free.length > 1 ? free.splice(rng.int(0, free.length - 1), 1)[0] : free.pop();
      placeItem(content, location, point ?? fallen.position, item);
    }
  }
  const death = {
    type: "actorDied",
    actor,
    at,
    fallen,
    ...(entity?.faction ? { faction: entity.faction } : {}),
    ...(entity?.combat?.victoryAwarded
      ? {
          awardedXp: victoryShare(content, entity.templateId),
        }
      : {}),
  } as const;
  const events: GameEvent[] = [killer === undefined ? death : { ...death, killer }];
  if (actor === state.core.playerId) {
    events.push({ type: "playerDied", actor, at });
  }
  return events;
}
