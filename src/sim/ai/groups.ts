import { chebyshevDistance } from "../core/geometry";
import { TICKS_PER_SECOND } from "../core/time";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";

export interface NpcGroupMembership {
  readonly id: string;
  readonly rank: number;
  readonly postRadius: number;
  readonly protects?: true;
  readonly seeksProtection?: true;
}

export const PERSONAL_THREAT_TICKS = 6 * TICKS_PER_SECOND;

export function npcGroupMember(content: ContentRegistry, entity: DeepReadonly<Entity>) {
  return entity.npcGroup ?? creatureTemplate(content, entity.templateId)?.npcGroup;
}

export function groupDuty(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  actor: DeepReadonly<Entity>,
) {
  const member = npcGroupMember(content, actor);
  const from = actor.position;
  if (!member || !from || actor.companion) {
    return;
  }
  const peers = Object.values(state.location.entities).flatMap((entity) => {
    const profile = npcGroupMember(content, entity);
    return entity.id !== actor.id &&
      entity.actor &&
      entity.position &&
      !entity.companion &&
      profile?.id === member.id &&
      entity.combat?.morale !== "surrender"
      ? [{ entity, profile, point: entity.position }]
      : [];
  });
  const defended = member.protects
    ? peers
        .filter(({ profile }) => profile.rank >= member.rank)
        .sort(
          (a, b) =>
            b.profile.rank - a.profile.rank ||
            chebyshevDistance(from, a.point) - chebyshevDistance(from, b.point) ||
            a.entity.id - b.entity.id,
        )[0]
    : undefined;
  const cover = member.seeksProtection
    ? peers
        .filter(({ profile }) => profile.protects)
        .sort(
          (a, b) =>
            chebyshevDistance(from, a.point) - chebyshevDistance(from, b.point) ||
            a.entity.id - b.entity.id,
        )[0]?.point
    : undefined;

  const attacked = (victim: DeepReadonly<Entity>, enemy: DeepReadonly<Entity>) =>
    victim.brain?.memory.attackedBy?.id === enemy.id &&
    victim.brain.memory.attackedBy.until > state.core.time;
  const threatens = (victim: DeepReadonly<Entity>, enemy: DeepReadonly<Entity>) =>
    attacked(victim, enemy) || enemy.combat?.aim?.target === victim.id;

  return {
    member,
    defended: defended?.entity,
    cover,
    priority(enemy: DeepReadonly<Entity>): readonly [number, number] {
      const tier = attacked(actor, enemy)
        ? 4
        : threatens(actor, enemy)
          ? 3
          : defended && attacked(defended.entity, enemy)
            ? 2
            : defended && threatens(defended.entity, enemy)
              ? 1
              : 0;
      return [
        tier,
        defended && enemy.position && tier < 3
          ? chebyshevDistance(defended.point, enemy.position)
          : 0,
      ];
    },
  };
}
