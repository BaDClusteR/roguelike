import { npcGroupMember, PERSONAL_THREAT_TICKS } from "../ai/groups";
import { chebyshevDistance } from "../core/geometry";
import { sightRadius } from "../rules/wounds";
import { isKnownFaction } from "../rules/reputation";
import { attitude } from "../rules/relations";
import { sameParty } from "../rules/party";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";

export function retaliate(
  state: GameView,
  content: ContentRegistry,
  actor: Entity,
  defender: Entity,
): void {
  if (sameParty(actor, defender)) {
    return;
  }
  if (defender.combat?.morale === "surrender") {
    if (actor.id === state.core.playerId) {
      state.core.attackedSurrendered = true;
    }
    return;
  }
  if (defender.brain && npcGroupMember(content, defender)) {
    defender.brain.memory = {
      ...defender.brain.memory,
      attackedBy: {
        id: actor.id,
        until: Math.min(Number.MAX_SAFE_INTEGER, state.core.time + PERSONAL_THREAT_TICKS),
      },
    };
  }
  if (actor.id === state.core.playerId && defender.combat?.parley?.spared) {
    delete defender.combat.parley;
  }
  const alreadyHostile =
    attitude(content, defender, actor, state.core, state.location.entities) === "hostile";
  const usesReputation =
    actor.id === state.core.playerId && isKnownFaction(content, defender.faction);
  for (const entity of Object.values(state.location.entities)) {
    const sameFaction = defender.faction && entity.faction === defender.faction;
    const profile = entity.brain && content.brains?.[entity.brain.profileId];
    const providesProtection =
      profile?.protectsFaction &&
      entity.position &&
      defender.position &&
      chebyshevDistance(entity.position, defender.position) <= sightRadius(content, entity);
    const ally = sameFaction && (providesProtection || (!alreadyHostile && !usesReputation));
    // An attack on a member of a group is answered by its attitude, see `reputationEvents`.
    const victim = entity.id === defender.id && !alreadyHostile && !usesReputation;
    if (!entity.actor || entity.id === actor.id || (!ally && !victim)) {
      continue;
    }
    if (!entity.hostileTo?.includes(actor.id)) {
      (entity.hostileTo ??= []).push(actor.id);
    }
  }
}
