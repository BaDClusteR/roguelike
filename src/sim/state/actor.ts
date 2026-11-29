import type { ContentRegistry } from "../templates";
import { creatureSpeed, creatureTemplate } from "../templates";
import type { Entity } from "./state";

export function initializeActor(content: ContentRegistry, entity: Entity): void {
  const { actor, id, templateId } = entity;
  if (!actor) {
    return;
  }
  creatureSpeed(content, templateId);
  const template = creatureTemplate(content, templateId);
  const radius = template?.sightRadius;
  if (radius !== undefined && (!Number.isSafeInteger(radius) || radius < 0)) {
    throw new Error(`Invalid starting sight radius for actor ${id}.`);
  }
  if (!Number.isSafeInteger(actor.nextActAt) || actor.nextActAt < 0) {
    throw new Error(`Invalid starting turn time for actor ${id}.`);
  }
  if (template?.maxHp !== undefined) {
    const hp = entity.health?.hp ?? template.maxHp;
    if (
      !Number.isSafeInteger(template.maxHp) ||
      !Number.isSafeInteger(hp) ||
      hp < 1 ||
      hp > template.maxHp
    ) {
      throw new Error(`Invalid starting health for actor ${id}.`);
    }
    entity.health = { hp };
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
}
