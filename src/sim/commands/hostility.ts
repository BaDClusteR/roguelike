import { isKnownFaction } from "../rules/reputation";
import { attitude } from "../rules/relations";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";

export function retaliate(
  state: GameView,
  content: ContentRegistry,
  actor: Entity,
  defender: Entity,
): void {
  if (defender.combat?.morale === "surrender") {
    if (actor.id === state.core.playerId) {
      state.core.attackedSurrendered = true;
    }
    return;
  }
  if (attitude(content, defender, actor, state.core) === "hostile") {
    return;
  }
  const usesReputation =
    actor.id === state.core.playerId && isKnownFaction(content, defender.faction);
  for (const entity of Object.values(state.location.entities)) {
    const sameFaction = !usesReputation && defender.faction && entity.faction === defender.faction;
    if (!entity.actor || entity.id === actor.id || (!sameFaction && entity.id !== defender.id)) {
      continue;
    }
    if (!entity.hostileTo?.includes(actor.id)) {
      (entity.hostileTo ??= []).push(actor.id);
    }
  }
}
