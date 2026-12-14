import type { Point } from "../core/geometry";
import type { EntityId } from "../core/ids";
import { Rng } from "../core/rng";
import type { GameEvent } from "../events/event";
import { effectiveStats, maximumHealth } from "../rules/combat";
import { recoverPsi } from "../rules/psi";
import { ageNeeds, needGauges, needStage, nextNeedChange, recoveryPercent } from "../rules/needs";
import type { ActiveEffect, EffectId, PsiAbilityId } from "../state/effects";
import type { ItemTemplateId } from "../state/items";
import type { SpatialIndex } from "../state/spatial-index";
import type { Entity, GameView } from "../state/state";
import { syncVitals } from "../state/actor";
import type { ActionEffect, ContentRegistry } from "../templates";
import { combatant, removeActor } from "./actor-death";
import { advanceBlood, nextBloodTick } from "./blood";
import { applyImpulse } from "./impulse";
import { recoverHealth } from "./wounds";

export function applyEffect(
  state: GameView,
  content: ContentRegistry,
  target: Entity,
  effectId: EffectId,
  { duration, sourceId }: { readonly duration?: number; readonly sourceId?: EntityId } = {},
): GameEvent[] {
  const template = content.effects?.[effectId];
  const at = state.core.time;
  if (!template || template.wound || !target.position || at === Number.MAX_SAFE_INTEGER) {
    return [];
  }
  const expiresAt = Math.min(Number.MAX_SAFE_INTEGER, at + (duration ?? template.duration));
  if (template.interruptsPreparation && target.combat) {
    delete target.combat.preparation;
    delete target.combat.aim;
  }
  const effects = (target.effects ??= []);
  let effect = effects.find((current) => current.effectId === effectId);
  if (effect) {
    effect.expiresAt = Math.max(effect.expiresAt, expiresAt);
    if (template.stacking.kind === "stack") {
      effect.stacks = Math.min(template.stacking.max, effect.stacks + 1);
    }
  } else {
    effect = { effectId, expiresAt, stacks: 1 };
    if (
      template.periodic &&
      (!template.need || content.needs?.depletionCanKill) &&
      template.periodic.interval <= Number.MAX_SAFE_INTEGER - at
    ) {
      effect.nextTickAt = at + template.periodic.interval;
    }
    effects.push(effect);
  }
  if (sourceId === undefined) {
    delete effect.sourceId;
  } else {
    effect.sourceId = sourceId;
  }
  syncVitals(content, target);
  return [
    {
      type: "effectApplied",
      actor: target.id,
      at,
      subject: combatant(target, target.position),
      effectId,
      stacks: effect.stacks,
    },
  ];
}

export function updateNeedEffects(
  state: GameView,
  content: ContentRegistry,
  target: Entity,
): GameEvent[] {
  if (!content.needs || !target.needs) {
    return [];
  }
  const events: GameEvent[] = [];
  for (const gauge of needGauges) {
    const next = needStage(content.needs, target.needs, gauge)?.effect;
    const active = target.effects?.find(
      ({ effectId }) => content.effects?.[effectId]?.need === gauge,
    );
    if (next === active?.effectId) {
      if (active) {
        const periodic = content.effects?.[active.effectId]?.periodic;
        if (!content.needs.depletionCanKill) {
          delete active.nextTickAt;
        } else if (
          periodic &&
          active.nextTickAt === undefined &&
          periodic.interval <= Number.MAX_SAFE_INTEGER - state.core.time
        ) {
          active.nextTickAt = state.core.time + periodic.interval;
        }
      }
      continue;
    }
    if (active) {
      target.effects = target.effects?.filter((effect) => effect !== active);
    }
    if (next) {
      applyEffect(state, content, target, next);
    } else {
      syncVitals(content, target);
    }
    events.push({
      type: "needChanged",
      actor: target.id,
      at: state.core.time,
      gauge,
      ...(next ? { effectId: next } : {}),
    });
  }
  return events;
}

function harm(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  target: Entity,
  amount: number,
  cause: EffectId | PsiAbilityId | ItemTemplateId,
  rng: Rng,
  sourceId?: EntityId,
): GameEvent[] {
  if (!target.health || !target.position) {
    return [];
  }
  const subject = combatant(target, target.position);
  const damage = target.invulnerable ? 0 : amount;
  const hpLost = Math.min(target.health.hp, damage);
  target.health.hp = Math.max(0, target.health.hp - damage);
  const events: GameEvent[] = [
    {
      type: "effectDamage",
      actor: target.id,
      at: state.core.time,
      subject,
      cause,
      amount: damage,
      hpLost,
      ...(sourceId !== undefined && { source: sourceId }),
    },
  ];
  if (target.health.hp === 0) {
    events.push(
      ...removeActor(state, content, spatial, subject, rng, sourceId, {
        cause: { kind: "effect", id: cause },
      }),
    );
  }
  return events;
}

export function applyActionEffects(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  target: Entity,
  sourceId: EntityId,
  source: Point,
  effects: readonly ActionEffect[],
  cause: PsiAbilityId | ItemTemplateId,
  rng: Rng,
): GameEvent[] {
  const events: GameEvent[] = [];
  for (const effect of effects) {
    const from = target.position;
    if (!from || !state.location.entities[target.id]) {
      break;
    }
    switch (effect.type) {
      case "effect": {
        events.push(...applyEffect(state, content, target, effect.effectId, { sourceId }));
        break;
      }
      case "heal": {
        const maximum = maximumHealth(content, target);
        if (target.health && maximum !== undefined) {
          const amount = Math.max(0, Math.min(effect.amount, maximum - target.health.hp));
          if (amount > 0) {
            target.health.hp += amount;
            events.push({
              type: "actorHealed",
              actor: target.id,
              at: state.core.time,
              subject: combatant(target, from),
              amount,
            });
          }
        }
        break;
      }
      case "damage": {
        events.push(...harm(state, content, spatial, target, effect.amount, cause, rng, sourceId));
        break;
      }
      case "push": {
        events.push(...applyImpulse(state, content, spatial, target, source, effect.force, rng));
        break;
      }
    }
  }
  return events;
}

function syncPsi(content: ContentRegistry, entity: Entity, elapsed: number): void {
  if (entity.psi) {
    recoverPsi(
      entity.psi,
      effectiveStats(content, entity).intelligence,
      elapsed,
      recoveryPercent(content, entity, "psiRecovery"),
    );
  }
}

export function advanceTimedEffects(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  targetTime: number,
  emit: (events: readonly GameEvent[]) => void,
  restingId?: EntityId,
  stop?: () => boolean,
  sleeping = false,
  scheduled?: { next(): number; run(): void },
): void {
  const { core, location } = state;
  while (core.time < targetTime) {
    const entities = Object.values(location.entities);
    let next = Math.min(targetTime, nextBloodTick(location), scheduled?.next() ?? Infinity);
    const hero = location.entities[core.playerId];
    const needs = hero?.needs;
    if (needs && content.needs) {
      next = Math.min(next, core.time + nextNeedChange(content.needs, needs, sleeping));
    }
    const restRate = content.recovery?.restRate ?? 1;
    for (const entity of entities) {
      for (const effect of entity.effects ?? []) {
        if (effect.wound?.severity === "heavy" && !effect.wound.treated) {
          continue;
        }
        const decay = effect.wound && entity.id === restingId ? restRate : 1;
        const due = core.time + Math.ceil((effect.expiresAt - core.time) / decay);
        next = Math.min(next, due, effect.nextTickAt ?? Infinity);
      }
    }
    next = Math.max(core.time, next);
    const elapsed = next - core.time;
    core.time = next;
    for (const entity of entities) {
      syncPsi(content, entity, elapsed);
      if (content.recovery) {
        recoverHealth(content, entity, next - elapsed, next, entity.id === restingId);
      }
      if (entity.id === restingId && restRate > 1) {
        for (const effect of entity.effects ?? []) {
          if (effect.wound && (effect.wound.severity === "light" || effect.wound.treated)) {
            effect.expiresAt = Math.max(next, effect.expiresAt - elapsed * (restRate - 1));
          }
        }
      }
    }
    scheduled?.run();
    if (!location.entities[core.playerId]) {
      return;
    }
    advanceBlood(state, content);
    for (const entity of entities
      .filter(({ effects, id }) => location.entities[id] && effects?.length)
      .sort((a, b) => a.id - b.id)) {
      for (const effect of [...(entity.effects ?? [])]) {
        tickEffect(state, content, spatial, entity, effect, emit);
        if (!location.entities[entity.id]) {
          break;
        }
      }
      if (!location.entities[core.playerId]) {
        return;
      }
    }
    if (needs && content.needs) {
      ageNeeds(content.needs, needs, elapsed, sleeping);
      const changed = updateNeedEffects(state, content, hero);
      if (changed.length) {
        emit(changed);
      }
    }
    if (stop?.()) {
      return;
    }
  }
}

function tickEffect(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  entity: Entity,
  effect: ActiveEffect,
  emit: (events: readonly GameEvent[]) => void,
): void {
  const { effectId, expiresAt, nextTickAt, stacks } = effect;
  const template = content.effects?.[effectId];
  const at = state.core.time;
  if (effect.wound?.severity === "heavy" && !effect.wound.treated) {
    return;
  }
  if (nextTickAt !== undefined && nextTickAt <= Math.min(at, expiresAt)) {
    const periodic = template?.periodic;
    if (periodic && (!template.need || content.needs?.depletionCanKill)) {
      if (periodic.interval <= Number.MAX_SAFE_INTEGER - nextTickAt) {
        effect.nextTickAt = nextTickAt + periodic.interval;
      } else {
        delete effect.nextTickAt;
      }
      emit(
        harm(
          state,
          content,
          spatial,
          entity,
          periodic.damage * stacks,
          effectId,
          new Rng(state.core.rng),
          effect.sourceId,
        ),
      );
      if (!state.location.entities[entity.id]) {
        return;
      }
    } else {
      delete effect.nextTickAt;
    }
  }
  if (expiresAt <= at) {
    entity.effects = entity.effects?.filter((entry) => entry !== effect);
    if (entity.position) {
      emit([
        {
          type: "effectExpired",
          actor: entity.id,
          at,
          subject: combatant(entity, entity.position),
          effectId,
          stacks,
        },
      ]);
    }
    if (template?.after) {
      emit(applyEffect(state, content, entity, template.after, { sourceId: effect.sourceId }));
    }
    syncVitals(content, entity);
  }
}
