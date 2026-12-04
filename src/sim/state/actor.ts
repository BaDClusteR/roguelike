import type { ContentRegistry } from "../templates";
import { effectiveStats, maximumHealth } from "../rules/combat";
import { psiMaximum, recoverPsi } from "../rules/psi";
import { recoveryPercent } from "../rules/needs";
import { creatureSpeed, creatureTemplate } from "../templates";
import type { Entity } from "./state";

export function initializeActor(content: ContentRegistry, entity: Entity): void {
  const { actor, id, templateId } = entity;
  if (!actor) {
    const explosive = entity.object && content.objects?.[entity.object]?.explosive;
    if (explosive) {
      entity.health ??= { hp: explosive.hp };
    }
    return;
  }
  creatureSpeed(content, templateId);
  const template = creatureTemplate(content, templateId);
  const radius = template?.sightRadius;
  if (radius !== undefined && (!Number.isSafeInteger(radius) || radius < 0)) {
    throw new Error(`Invalid starting sight radius for actor ${id}.`);
  }
  const nightSight = template?.nightSight;
  if (nightSight !== undefined && (!Number.isSafeInteger(nightSight) || nightSight < 1)) {
    throw new Error(`Invalid night sight for actor ${id}.`);
  }
  if (!Number.isSafeInteger(actor.nextActAt) || actor.nextActAt < 0) {
    throw new Error(`Invalid starting turn time for actor ${id}.`);
  }
  const maxHp = maximumHealth(content, entity);
  if (maxHp !== undefined) {
    const hp = entity.health?.hp ?? maxHp;
    if (
      !Number.isSafeInteger(maxHp) ||
      (template?.maxHp ?? 0) < 1 ||
      !Number.isSafeInteger(hp) ||
      hp < 1 ||
      hp > maxHp
    ) {
      throw new Error(`Invalid starting health for actor ${id}.`);
    }
    entity.health = { hp };
  }
  if (template?.merchant) {
    entity.merchant ??= { templateId: template.merchant };
  }
  if (template?.talker) {
    entity.talker ??= template.talker;
  }
  if (template?.faction && !entity.faction) {
    entity.faction = template.faction;
  }
  if (template?.brain && !entity.brain) {
    entity.brain = { profileId: template.brain, memory: {} };
  }
  if (entity.brain && !content.brains?.[entity.brain.profileId]) {
    throw new Error(`Unknown brain profile for actor ${id}.`);
  }
  if (
    entity.brain &&
    entity.position &&
    content.brains?.[entity.brain.profileId]?.tactics?.guardTerritory &&
    !entity.brain.memory.tactics?.post
  ) {
    entity.brain.memory = {
      ...entity.brain.memory,
      tactics: { ...entity.brain.memory.tactics, post: { ...entity.position } },
    };
  }
  if (
    entity.brain &&
    entity.position &&
    !entity.brain.memory.post &&
    (entity.npcGroup || template?.npcGroup || entity.activity === "guard")
  ) {
    entity.brain.memory = { ...entity.brain.memory, post: { ...entity.position } };
  }
  if (template?.psiAbilities?.length) {
    entity.psi ??= {
      points: psiMaximum(effectiveStats(content, entity).intelligence),
      recovery: 0,
    };
  }
}

export function syncVitals(content: ContentRegistry, entity: Entity, elapsed = 0): void {
  if (entity.health) {
    const maximum = maximumHealth(content, entity);
    if (maximum !== undefined) {
      entity.health.hp = Math.min(entity.health.hp, maximum);
    }
  }
  if (entity.psi) {
    recoverPsi(
      entity.psi,
      effectiveStats(content, entity).intelligence,
      elapsed,
      recoveryPercent(content, entity, "psiRecovery"),
    );
  }
}
