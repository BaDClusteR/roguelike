import { giveXp } from "../commands/progression";
import type { GameView } from "../state/state";
import { creatureTemplate } from "../templates";
import type { GameEvent } from "./event";
import type { EventContext } from "./log";

export function progressionEvents(
  { core, location }: GameView,
  event: GameEvent,
  { content, progressionPlayer }: EventContext,
): GameEvent[] {
  const player = progressionPlayer ?? location.entities[core.playerId];
  if (!player?.progression || !content.progression) {
    return [];
  }
  if (
    event.type === "actorDied" &&
    (event.killer === player.id || event.creditedTo === player.id) &&
    event.actor !== player.id &&
    event.partyLeader !== player.id
  ) {
    return giveXp(
      content,
      player,
      event.at,
      (creatureTemplate(content, event.fallen.templateId)?.xp ?? 0) - (event.awardedXp ?? 0),
    );
  }
  if (event.type === "moraleChanged" && event.victor === player.id) {
    return giveXp(content, player, event.at, event.xp);
  }
  if (
    event.type === "locationEntered" &&
    event.actor === player.id &&
    !player.progression.visited.includes(event.location)
  ) {
    player.progression.visited.push(event.location);
    return giveXp(
      content,
      player,
      event.at,
      content.progression.discoveryXp?.[event.location] ?? 0,
    );
  }
  return [];
}
