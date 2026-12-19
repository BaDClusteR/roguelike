import type { Point } from "../core/geometry";
import { DIRECTIONS, step } from "../core/geometry";
import { cellIndex, neighbors } from "../core/grid";
import type { EntityId } from "../core/ids";
import type { Rng } from "../core/rng";
import type { Combatant, GameEvent } from "../events/event";
import { isOwnBadge } from "../rules/badge";
import { placeItem } from "../rules/items";
import { canStandAt } from "../rules/terrain";
import type { SpatialIndex } from "../state/spatial-index";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { recordCorpse } from "./blood";
import { maximumHealth, victoryShare } from "../rules/combat";
import type { DamageCause } from "../state/statistics";
import { applyImpulse } from "./impulse";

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
  {
    leaveCorpse = true,
    impulse,
    cause,
  }: {
    leaveCorpse?: boolean;
    impulse?: { origin: Point; force: number };
    cause?: DamageCause;
  } = {},
): GameEvent[] {
  const actor = fallen.id;
  const at = state.core.time;
  const entity = state.location.entities[actor];
  const maximum = entity && maximumHealth(content, entity);
  const creditedTo =
    killer === undefined ? undefined : state.location.entities[killer]?.companion?.leaderId;
  const items = entity?.inventory?.items ?? [];
  if (entity && leaveCorpse) {
    recordCorpse(state, content, entity, fallen.position);
  }
  delete state.location.entities[actor];
  const named = entity?.tag && state.core.world?.npcs?.[entity.tag];
  if (named && named.id === actor) {
    named.dead = true;
  }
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
        canStandAt(content, location, point) &&
        spatial.actorAt(point) === undefined &&
        !blocked.has(cellIndex(point, location.width)),
    );
    for (const item of items) {
      if (isOwnBadge(content, entity, item)) {
        // It stays clipped to the clothes, so the body can still be told by name.
        placeItem(content, location, fallen.position, item);
        continue;
      }
      let landing: Point | undefined;
      if (impulse) {
        const { position: from } = fallen;
        const origin =
          from.x === impulse.origin.x && from.y === impulse.origin.y
            ? step(from, rng.pick(DIRECTIONS))
            : impulse.origin;
        const dropped = { id: item.id, position: from, item };
        applyImpulse(state, content, spatial, dropped, origin, impulse.force, rng);
        if (dropped.position !== from) {
          const index = free.findIndex(
            ({ x, y }) => x === dropped.position.x && y === dropped.position.y,
          );
          if (index >= 0) {
            free.splice(index, 1);
          }
          landing = dropped.position;
        }
      }
      landing ??= free.length > 1 ? free.splice(rng.int(0, free.length - 1), 1)[0] : free.pop();
      landing ??= fallen.position;
      if (impulse) {
        // Keep this drop independent of floor stacks still being processed by the same wave.
        location.entities[item.id] = { id: item.id, position: { ...landing }, item };
      } else {
        placeItem(content, location, landing, item);
      }
    }
  }
  const death = {
    type: "actorDied",
    actor,
    at,
    fallen,
    ...(cause && { cause }),
    ...(maximum && { maximumHealth: maximum }),
    ...(entity?.companion ? { partyLeader: entity.companion.leaderId } : {}),
    ...(entity?.faction ? { faction: entity.faction } : {}),
    ...(entity?.combat?.victoryAwarded
      ? {
          awardedXp: victoryShare(content, entity.templateId),
        }
      : {}),
  } as const;
  const events: GameEvent[] = [
    killer === undefined
      ? death
      : {
          ...death,
          killer,
          ...(creditedTo === undefined ? {} : { creditedTo }),
        },
  ];
  if (entity?.companion) {
    events.push({ type: "partyDied", actor: entity.companion.leaderId, at, subject: fallen });
  }
  for (const companion of Object.values(location.entities)) {
    if (companion.companion?.leaderId === actor) {
      delete companion.companion;
    }
  }
  if (actor === state.core.playerId) {
    state.core.statistics.fall = {
      place: { ...fallen.position },
      lantern: items.some(({ lit }) => lit),
    };
    delete state.core.interaction;
    events.push({ type: "playerDied", actor, at });
  }
  return events;
}
