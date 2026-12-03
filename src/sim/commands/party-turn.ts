import { combatant } from "./actor-death";
import type { RejectedCommand } from "./command";
import { companionsOf } from "../rules/party";
import type { GameEvent } from "../events/event";
import type { Entity, GameView, PartySituation } from "../state/state";
import type { ContentRegistry } from "../templates";
import { Rng } from "../core/rng";

export function changeParty(
  state: GameView,
  content: ContentRegistry,
  leader: Entity | undefined,
  follower: Entity | undefined,
  join: boolean,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  if (
    !leader?.actor ||
    !leader.health ||
    leader.companion ||
    leader.id === follower?.id ||
    !follower?.actor ||
    !follower.health ||
    !follower.position ||
    !follower.brain ||
    !content.party
  ) {
    return { ok: false, reason: "command.noCompanion" };
  }
  const at = state.core.time;
  const subject = combatant(follower, follower.position);
  if (join) {
    if (state.core.flags?.[`party.refused.${follower.id}`]) {
      return { ok: false, reason: "command.companionRefuses" };
    }
    if (
      follower.companion ||
      companionsOf(state.location, follower.id).length ||
      follower.combat?.morale === "surrender"
    ) {
      return { ok: false, reason: "command.noCompanion" };
    }
    if (companionsOf(state.location, leader.id).length >= content.party.limit) {
      return { ok: false, reason: "command.partyFull" };
    }
    follower.companion = { leaderId: leader.id };
    if (follower.hostileTo) {
      follower.hostileTo = follower.hostileTo.filter((id) => id !== leader.id);
    }
    follower.brain.memory = {};
    return { ok: true, events: [{ type: "partyJoined", actor: leader.id, at, subject }] };
  }
  if (follower.companion?.leaderId !== leader.id) {
    return { ok: false, reason: "command.noCompanion" };
  }
  delete follower.companion;
  follower.brain.memory = {};
  if (follower.combat) {
    delete follower.combat.aim;
    delete follower.combat.preparation;
  }
  return { ok: true, events: [{ type: "partyLeft", actor: leader.id, at, subject }] };
}

export function companionSpeech(
  state: GameView,
  content: ContentRegistry,
  entity: Entity | undefined,
  situation: PartySituation | undefined,
): GameEvent[] {
  if (!entity || !content.party || !situation) {
    return [];
  }
  const { brain, companion, position } = entity;
  if (!brain || !companion || !position) {
    return [];
  }
  const at = state.core.time;
  const last = companion.lastSpeech?.[situation];
  const lines = content.brains?.[brain.profileId]?.companion?.lines[situation];
  if (!lines?.length || (last !== undefined && at - last < content.party.cooldown)) {
    return [];
  }
  (companion.lastSpeech ??= {})[situation] = at;
  const rng = new Rng(state.core.rng);
  return [
    {
      type: "partySpeech",
      actor: entity.id,
      at,
      subject: combatant(entity, position),
      textKey: lines.length > 1 ? rng.pick(lines) : lines[0]!,
    },
    { type: "noiseEmitted", actor: entity.id, at, kind: "shout", position: { ...position } },
  ];
}

export function reactToPartyDamage(
  state: GameView,
  content: ContentRegistry,
  event: GameEvent,
): GameEvent[] {
  if (
    (event.type !== "damageTaken" &&
      event.type !== "blastDamage" &&
      event.type !== "effectDamage") ||
    !content.party ||
    event.amount <= 0
  ) {
    return [];
  }
  const hit = event.type === "damageTaken" ? event.target : event.subject;
  const follower = state.location.entities[hit.id];
  const companion = follower?.companion;
  if (!companion || companion.leaderId !== event.actor) {
    return [];
  }
  companion.friendlyHits = (companion.friendlyHits ?? 0) + 1;
  if (companion.friendlyHits < content.party.friendlyHits) {
    return [];
  }
  const dropped = changeParty(
    state,
    content,
    state.location.entities[event.actor],
    follower,
    false,
  );
  if (dropped.ok) {
    (state.core.flags ??= {})[`party.refused.${hit.id}`] = true;
  }
  return dropped.ok
    ? [{ type: "partyBetrayed", at: event.at, actor: event.actor, subject: hit }]
    : [];
}
