import { recoverSurrendered } from "../commands/parley";
import { TICKS_PER_SECOND } from "../core/time";
import { recoverHealth } from "../commands/wounds";
import { clearExpiredSmoke } from "../rules/smoke";
import { expireDevices } from "../commands/throw";
import { syncVitals } from "../state/actor";
import type { Actor, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { Point } from "../core/geometry";
import { applyBusinessHours, placeScheduledActors } from "./schedule";
import { invalidateLighting } from "../rules/light";

export function catchUp(
  location: LocationState,
  content: ContentRegistry,
  at: number,
  arrival?: Point,
): void {
  clearExpiredSmoke(location, at);
  expireDevices(content, location, at);
  const elapsed = location.lastSimulatedAt === undefined ? 0 : at - location.lastSimulatedAt;
  const from = location.lastSimulatedAt ?? 0;
  for (const entity of Object.values(location.entities)) {
    if (entity.actor) {
      catchUpActor(content, entity as Actor, from, at, elapsed);
    }
  }
  for (const corpse of Object.values(location.corpses ?? {})) {
    if (corpse.leak) {
      corpse.leak.nextAt = Math.min(Number.MAX_SAFE_INTEGER, corpse.leak.nextAt + elapsed);
    }
  }
  if (applyBusinessHours(location, content, at, arrival).length) {
    invalidateLighting(location);
  }
  placeScheduledActors(location, content, at, arrival);
  location.lastSimulatedAt = at;
}

export function catchUpActor(
  content: ContentRegistry,
  entity: Actor,
  from: number,
  at: number,
  elapsed = at - from,
): void {
  const delay = Math.max(0, entity.actor.nextActAt - from);
  entity.actor.nextActAt = Math.min(Number.MAX_SAFE_INTEGER, at + delay);
  if (elapsed === 0) {
    return;
  }
  recoverSurrendered(content, entity, from, at);
  recoverHealth(content, entity, from, at);
  if (entity.effects) {
    entity.effects = entity.effects.filter(
      ({ expiresAt, wound }) => (wound?.severity === "heavy" && !wound.treated) || expiresAt > at,
    );
    for (const effect of entity.effects) {
      const interval = content.effects?.[effect.effectId]?.periodic?.interval;
      if (interval && effect.nextTickAt !== undefined && effect.nextTickAt <= at) {
        const missed = Math.floor((at - effect.nextTickAt) / interval) + 1;
        const next = effect.nextTickAt + missed * interval;
        if (next <= effect.expiresAt) {
          effect.nextTickAt = next;
        } else {
          delete effect.nextTickAt;
        }
      }
    }
  }
  if (entity.bleeding) {
    if (entity.bleeding.until <= at) {
      delete entity.bleeding;
    } else if (entity.bleeding.nextAt <= at) {
      entity.bleeding.nextAt = Math.min(entity.bleeding.until, at + TICKS_PER_SECOND);
    }
  }
  syncVitals(content, entity, elapsed);
}
