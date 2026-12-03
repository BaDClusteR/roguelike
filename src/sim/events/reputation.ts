import { isKnownFaction, reputation, setReputation } from "../rules/reputation";
import type { GameView } from "../state/state";
import { creatureTemplate } from "../templates";
import type { GameEvent } from "./event";
import type { EventContext } from "./log";

const ATTACK_PENALTY = 30;
const KILL_PENALTY = 30;

export function reputationEvents(
  { core, location }: GameView,
  event: GameEvent,
  { content }: EventContext,
): GameEvent[] {
  if (
    event.type === "actorDied" &&
    event.killer === core.playerId &&
    event.partyLeader !== core.playerId &&
    isKnownFaction(content, event.faction)
  ) {
    return setReputation(core, event.faction, reputation(core, event.faction) - KILL_PENALTY);
  }
  const victim =
    event.type === "attackMissed" || event.type === "damageTaken"
      ? event.target
      : event.type === "blastDamage" || event.type === "aggression"
        ? event.subject
        : undefined;
  if (!victim || event.actor !== core.playerId || victim.id === core.playerId) {
    return [];
  }
  if (location.entities[victim.id]?.companion?.leaderId === event.actor) {
    return [];
  }
  const faction =
    location.entities[victim.id]?.faction ?? creatureTemplate(content, victim.templateId)?.faction;
  return isKnownFaction(content, faction)
    ? setReputation(core, faction, reputation(core, faction) - ATTACK_PENALTY)
    : [];
}
