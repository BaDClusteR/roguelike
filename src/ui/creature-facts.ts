import { specialArea } from "../sim/rules/special-attack";
import { woundPenalties } from "../sim/rules/wounds";
import type { DeepReadonly } from "../sim/state/readonly";
import type { Entity, LocationState } from "../sim/state/state";
import type { ContentRegistry } from "../sim/templates";
import { creatureTemplate } from "../sim/templates";

export function conditionKey(hp: number, maximum: number): string {
  if (hp >= maximum) {
    return "ui.world.condition.healthy";
  }
  if (hp * 4 >= maximum * 3) {
    return "ui.world.condition.light";
  }
  if (hp * 2 >= maximum) {
    return "ui.world.condition.wounded";
  }
  return hp * 4 >= maximum ? "ui.world.condition.heavy" : "ui.world.condition.critical";
}

/** What a creature is up to. A trained `eye` also sees that a special attack would reach it. */
export function intentionOf(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  entity: DeepReadonly<Entity>,
  eye: DeepReadonly<Entity> | undefined,
): string | undefined {
  const posture = entity.combat;
  if (posture?.morale === "surrender" || posture?.morale === "flee") {
    return posture.morale;
  }
  if (posture?.preparation) {
    return "preparing";
  }
  if (posture?.aim) {
    return "aiming";
  }
  const special = creatureTemplate(content, entity.templateId)?.specialAttack;
  const target = eye?.position;
  if (
    special &&
    target &&
    entity.position &&
    !posture?.exposed &&
    !(
      special.shape === "leap" &&
      woundPenalties(content, entity).some(({ blockedLeap }) => blockedLeap)
    ) &&
    specialArea(content, location, entity.position, target, special).some(
      (cell) => cell.x === target.x && cell.y === target.y,
    )
  ) {
    return "ready";
  }
  return posture?.morale === "enrage" ? "enrage" : undefined;
}
