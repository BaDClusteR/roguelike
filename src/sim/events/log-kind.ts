import type { EntityId } from "../core/ids";
import { isPsiAbilityId } from "../state/effects";
import type { ContentRegistry } from "../templates";
import type { Combatant, GameEvent } from "./event";

export const logKinds = [
  "find",
  "hurt",
  "dodge",
  "hit",
  "miss",
  "good",
  "quest",
  "psi",
  "alert",
  "word",
] as const;

/** What a message is about, from the hero's side. An ordinary message has no kind. */
export type LogKind = (typeof logKinds)[number];

export function isLogKind(value: unknown): value is LogKind {
  return (logKinds as readonly unknown[]).includes(value);
}

export function logKind(
  event: GameEvent,
  hero: EntityId,
  content: ContentRegistry,
): LogKind | undefined {
  const ours = event.actor === hero;
  const blow = (target: Combatant, from: EntityId | undefined) =>
    target.id === hero ? "hurt" : from === hero ? "hit" : undefined;

  switch (event.type) {
    case "damageTaken":
      return blow(event.target, event.actor);
    case "attackMissed":
      return event.target.id === hero ? "dodge" : ours ? "miss" : undefined;
    case "shotFired":
      return ours && event.impact.kind !== "actor" ? "miss" : undefined;
    case "blastDamage":
      return blow(event.subject, event.actor);
    case "effectDamage":
      return event.subject.id !== hero && isPsiAbilityId(event.cause)
        ? "psi"
        : blow(event.subject, event.source);
    case "woundInflicted":
      return blow(event.subject, event.source);
    case "playerDied":
      return "hurt";
    case "ordnanceFailed":
      return event.failure === "inHand" || event.failure === "disarm"
        ? ours
          ? "hurt"
          : undefined
        : "alert";
    case "mineTriggered":
      return event.subject.id === hero ? "hurt" : undefined;
    case "mineDisarmed":
      return !ours || event.outcome === "spoiled"
        ? undefined
        : event.outcome === "safe"
          ? "good"
          : "alert";
    case "mineNoticed":
      return "alert";
    case "mineSidestepped":
      return event.noticed ? undefined : "alert";
    case "mineLaid":
      return undefined;
    case "effectApplied":
      return ours
        ? content.effects?.[event.effectId]?.kind === "buff"
          ? "good"
          : "alert"
        : undefined;
    case "actorHealed":
    case "woundTreated":
    case "actorRested":
    case "levelUp":
    case "skillPointSpent":
      return ours ? "good" : undefined;
    case "timePassed":
      return event.interrupted ? undefined : "good";
    case "needChanged":
      return event.effectId ? "alert" : "good";
    case "partyJoined":
      return "good";
    case "partyDied":
    case "partyBetrayed":
    case "threatSpotted":
    case "overworldEncounter":
    case "keypadAlarm":
      return "alert";
    case "creatureCried":
      return event.cry === "squeal" ? undefined : "alert";
    case "actorStaggered":
      return ours ? "alert" : undefined;
    case "attackAimed":
      return event.target.id === hero ? "alert" : undefined;
    case "attackPrepared":
      return event.threatensPlayer ? "alert" : undefined;
    case "partySpeech":
    case "territoryWarned":
      return "word";
    case "psiUsed":
      return "psi";
    case "storyFragmentFound":
    case "questEntryAdded":
    case "factLearned":
      return "quest";
    case "itemPickedUp":
      return ours ? "find" : undefined;
    case "actorMoved":
    case "schematicRead":
    case "badgesCopied":
      return "find";
    // Ordinary messages.
    case "actorArrived":
    case "actorDied":
    case "actorFellAsleep":
    case "actorFled":
    case "actorLeft":
    case "actorSpawned":
    case "actorWaited":
    case "aggression":
    case "badgeRejected":
    case "blastTriggered":
    case "dialogChosen":
    case "dialogEnded":
    case "dialogStarted":
    case "documentRead":
    case "doorClosed":
    case "doorForced":
    case "doorLockChanged":
    case "doorOpened":
    case "effectExpired":
    case "electricDischarge":
    case "explosion":
    case "fixtureStruck":
    case "flagSet":
    case "hackAttempted":
    case "hackProgramUsed":
    case "hackStarted":
    case "interacted":
    case "itemDropped":
    case "itemEquipped":
    case "itemThrown":
    case "itemUnequipped":
    case "itemUsed":
    case "itemsTransferred":
    case "keypadOpened":
    case "keypadRejected":
    case "lightToggled":
    case "lightingChanged":
    case "locationEntered":
    case "lockInspected":
    case "memoOpened":
    case "merchantRestocked":
    case "moraleChanged":
    case "noiseAnswered":
    case "noiseEmitted":
    case "noiseHeard":
    case "objectDamaged":
    case "objectPushed":
    case "parleyHandover":
    case "partitionStruck":
    case "partyLeft":
    case "powerChanged":
    case "reputationChanged":
    case "scriptError":
    case "scriptItemChanged":
    case "scriptMessage":
    case "specialReleased":
    case "terminalActionCompleted":
    case "terminalClosed":
    case "terminalDestroyed":
    case "terminalMailRead":
    case "terminalOpened":
    case "stationHeard":
    case "terrainDestroyed":
    case "tradeCompleted":
    case "tradeEnded":
    case "tradeOpened":
    case "triggered":
    case "weaknessLearned":
    case "weaponCleaned":
    case "barkSpoken":
    case "weaponMisfired":
    case "weaponReloadStarted":
    case "weaponReloaded":
    case "weaponUnloaded":
    case "weaponFitted":
    case "weaponUnfitted":
    case "weatherChanged":
    case "xpGained":
      return undefined;
  }
}
