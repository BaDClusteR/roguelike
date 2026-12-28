import type { FactionId } from "../core/ids";
import { HOSTILE_REPUTATION, isKnownFaction, reputation, setReputation } from "../rules/reputation";
import type { GameView } from "../state/state";
import { creatureTemplate } from "../templates";
import type { ContentRegistry } from "../templates";
import type { GameEvent } from "./event";
import type { EventContext } from "./log";

/** An attack on somebody who meant no harm makes an enemy of the whole group, whatever was before. */
const ENEMY_REPUTATION = -60;
const KILL_PENALTY = 30;
/** Those who shoot on sight expect nothing else, but they count their dead too. */
const FOE_PENALTY = 5;

function isFoe(
  { core, location }: GameView,
  content: ContentRegistry,
  faction: FactionId,
): boolean {
  const own = location.entities[core.playerId]?.faction;
  return Boolean(own && content.relations?.[faction]?.[own] === "hostile");
}

/** Whoever speaks to the Courier or fights with them is no longer a stranger, nor is their group. */
export function meetGroups(
  { core, location }: GameView,
  event: GameEvent,
  { content }: EventContext,
): void {
  const other =
    event.type === "dialogStarted" && event.actor === core.playerId
      ? event.npc
      : event.type === "barkSpoken" ||
          ((event.type === "attackMissed" || event.type === "damageTaken") &&
            event.target.id === core.playerId)
        ? event.actor
        : undefined;
  const faction = other === undefined ? undefined : location.entities[other]?.faction;
  if (isKnownFaction(content, faction)) {
    (core.dealings ??= {})[faction] ??= [];
  }
}

export function reputationEvents(
  view: GameView,
  event: GameEvent,
  { content }: EventContext,
): GameEvent[] {
  const { core, location } = view;
  if (
    event.type === "actorDied" &&
    event.killer === core.playerId &&
    event.partyLeader !== core.playerId &&
    isKnownFaction(content, event.faction)
  ) {
    const standing = reputation(core, event.faction);
    if (isFoe(view, content, event.faction)) {
      return setReputation(core, event.faction, standing - FOE_PENALTY);
    }
    return setReputation(core, event.faction, standing - KILL_PENALTY, {
      type: "kill",
      ...(event.fallen.templateId && { who: event.fallen.templateId }),
    });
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
  if (!isKnownFaction(content, faction) || isFoe(view, content, faction)) {
    return [];
  }
  // Whoever is after the Courier already may be answered.
  const provoked =
    reputation(core, faction) <= HOSTILE_REPUTATION ||
    location.entities[victim.id]?.hostileTo?.includes(core.playerId);
  return provoked
    ? []
    : setReputation(core, faction, ENEMY_REPUTATION, {
        type: "attack",
        ...(victim.templateId && { who: victim.templateId }),
      });
}
