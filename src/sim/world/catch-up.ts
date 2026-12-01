import { TICKS_PER_SECOND } from "../core/time";
import { recoverHealth } from "../commands/wounds";
import { clearExpiredSmoke } from "../rules/smoke";
import { syncVitals } from "../state/actor";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";

export function catchUp(location: LocationState, content: ContentRegistry, at: number): void {
  clearExpiredSmoke(location, at);
  const elapsed = location.lastSimulatedAt === undefined ? 0 : at - location.lastSimulatedAt;
  const from = location.lastSimulatedAt ?? 0;
  for (const entity of Object.values(location.entities)) {
    if (!entity.actor) {
      continue;
    }
    const delay = Math.max(0, entity.actor.nextActAt - from);
    entity.actor.nextActAt = Math.min(Number.MAX_SAFE_INTEGER, at + delay);
    if (elapsed === 0) {
      continue;
    }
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
  for (const corpse of Object.values(location.corpses ?? {})) {
    if (corpse.leak) {
      corpse.leak.nextAt = Math.min(Number.MAX_SAFE_INTEGER, corpse.leak.nextAt + elapsed);
    }
  }
  location.lastSimulatedAt = at;
}
