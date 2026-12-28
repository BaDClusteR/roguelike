import type { DialogId, DialogLine } from "../dialog/types";
import type { QuestId } from "../quests/types";
import type { Direction, Point } from "../core/geometry";
import type { EntityId, FactionId, LocationId, TemplateId } from "../core/ids";
import type { ItemId, ItemTemplateId } from "../state/items";
import type { EffectId, PsiAbilityId } from "../state/effects";
import type { LineOfFire } from "../rules/line-of-fire";
import type { Attribute } from "../state/progression";
import type { HitQuality, Morale } from "../state/combat";
import type { Treatment, WoundSeverity, ZoneId } from "../state/wounds";
import type { FlagValue, ObjectId } from "../script/types";
import type { TerminalId } from "../terminal/types";
import type { NeedGauge } from "../rules/needs";
import type { NoiseKind, NoiseSource } from "../rules/noise";
import type { BlastProfile, PersonId } from "../templates";
import type { BlastCause, DamageCause } from "../state/statistics";
import type { WeatherKind } from "../world/weather";

interface TerminalEvent {
  readonly actor: EntityId;
  readonly at: number;
  readonly terminal: TerminalId;
}

export interface Combatant {
  readonly id: EntityId;
  readonly position: Point;
  readonly templateId?: TemplateId;
  readonly tag?: string;
}

interface AttackEvent {
  readonly actor: EntityId;
  readonly at: number;
  readonly attacker: Combatant;
  readonly target: Combatant;
}

export type Cry = "roar" | "growl" | "squeal" | "hiss";

export type GameEvent =
  | {
      readonly type: "documentRead";
      readonly actor: EntityId;
      readonly at: number;
      readonly document: string;
    }
  | {
      readonly type: "storyFragmentFound";
      readonly actor: EntityId;
      readonly at: number;
      readonly story: string;
      readonly fragment: string;
    }
  | {
      readonly type: "weatherChanged";
      readonly actor: EntityId;
      readonly at: number;
      readonly weather: WeatherKind;
    }
  | { readonly type: "overworldEncounter"; readonly actor: EntityId; readonly at: number }
  | {
      readonly type: "terminalDestroyed";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
      readonly nameKey: string;
    }
  | { readonly type: "objectPushed"; readonly actor: EntityId; readonly at: number }
  | {
      readonly type: "itemsTransferred";
      readonly actor: EntityId;
      readonly at: number;
      readonly target: EntityId;
    }
  | {
      readonly type: "partyJoined" | "partyLeft" | "partyDied" | "partyBetrayed" | "partySpeech";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly textKey?: string;
    }
  | {
      readonly type: "territoryWarned";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly textKey: string;
    }
  | {
      readonly type: "powerChanged";
      readonly actor: EntityId;
      readonly at: number;
      readonly circuit: string;
      readonly on: boolean;
    }
  | {
      readonly type: "schematicRead";
      readonly actor: EntityId;
      readonly at: number;
      readonly zone: string;
    }
  | {
      readonly type: "parleyHandover";
      readonly actor: EntityId;
      readonly at: number;
      readonly giver: EntityId;
      readonly items: readonly { readonly id: ItemTemplateId; readonly count: number }[];
    }
  | { readonly type: "lightingChanged"; readonly actor: EntityId; readonly at: number }
  | {
      readonly type: "blastTriggered";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
      readonly blast: BlastProfile;
    }
  | {
      readonly type: "objectDamaged";
      readonly actor: EntityId;
      readonly at: number;
      readonly object: ObjectId;
      readonly position: Point;
      readonly destroyed: boolean;
    }
  | ({
      readonly type: "noiseEmitted";
      readonly actor: EntityId;
      readonly at: number;
    } & NoiseSource)
  | {
      readonly type: "noiseHeard";
      readonly actor: EntityId;
      readonly at: number;
      readonly kind: NoiseKind;
      readonly loudness: number;
      readonly direction: Direction;
      readonly marker?: Point;
    }
  | { readonly type: "noiseAnswered"; readonly actor: EntityId; readonly at: number }
  | {
      /** A beast gives voice, and the hero hears it. */
      readonly type: "creatureCried";
      readonly actor: EntityId;
      readonly at: number;
      readonly cry: Cry;
      readonly loudness: number;
      readonly direction: Direction;
      readonly creature?: TemplateId;
      /** The hero can tell whose voice it is. */
      readonly known?: boolean;
      /** Where it seems to come from, when it is not seen. */
      readonly marker?: Point;
    }
  | {
      readonly type: "lightToggled";
      readonly actor: EntityId;
      readonly at: number;
      readonly enabled: boolean;
    }
  | {
      readonly type: "needChanged";
      readonly actor: EntityId;
      readonly at: number;
      readonly gauge: NeedGauge;
      readonly effectId?: EffectId;
    }
  | {
      readonly type: "actorLeft" | "actorArrived";
      readonly actor: EntityId;
      readonly at: number;
      readonly traveler: Combatant;
      readonly location: LocationId;
    }
  | {
      readonly type: "timePassed";
      readonly actor: EntityId;
      readonly at: number;
      readonly elapsed: number;
      readonly activity: "sleep" | "rest";
      readonly interrupted?: "threat" | "damage" | "noise";
    }
  | {
      readonly type:
        "keypadOpened" | "keypadRejected" | "hackStarted" | "hackAttempted" | "hackProgramUsed";
      readonly actor: EntityId;
      readonly at: number;
    }
  | {
      /** A code lock has noticed guessing. It is loud: see resolveSound in game.ts. */
      readonly type: "keypadAlarm";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
    }
  | (TerminalEvent &
      (
        | { readonly type: "terminalOpened" | "terminalClosed" }
        | { readonly type: "terminalMailRead"; readonly mail: string }
        | {
            readonly type: "terminalActionCompleted";
            readonly action: string;
            readonly resultKey: string;
          }
      ))
  | {
      readonly type: "questEntryAdded";
      readonly actor: EntityId;
      readonly at: number;
      readonly quest: QuestId;
    }
  | {
      readonly type: "tradeOpened" | "tradeEnded";
      readonly actor: EntityId;
      readonly at: number;
      readonly merchant: EntityId;
    }
  | {
      readonly type: "tradeCompleted";
      readonly actor: EntityId;
      readonly at: number;
      readonly merchant: EntityId;
      readonly cost: number;
      readonly proceeds: number;
    }
  | { readonly type: "merchantRestocked"; readonly actor: EntityId; readonly at: number }
  | {
      readonly type: "dialogStarted" | "dialogEnded";
      readonly actor: EntityId;
      readonly at: number;
      readonly npc: EntityId;
    }
  | {
      /** A single line over the head of the speaker: it opens nothing and is not logged. */
      readonly type: "barkSpoken";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
      readonly line: DialogLine;
    }
  | {
      readonly type: "dialogChosen";
      readonly dialog: DialogId;
      readonly actor: EntityId;
      readonly at: number;
      readonly npc: EntityId;
      readonly node: string;
      readonly choice: string;
    }
  | {
      readonly type: "reputationChanged";
      readonly actor: EntityId;
      readonly at: number;
      readonly faction: FactionId;
      readonly before: number;
      readonly after: number;
    }
  | {
      readonly type: "aggression";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
    }
  | {
      readonly type: "scriptMessage";
      readonly actor: EntityId;
      readonly at: number;
      readonly textKey: string;
      readonly important?: true;
    }
  | {
      readonly type: "scriptError";
      readonly actor: EntityId;
      readonly at: number;
      readonly reason: "limit" | "effect";
      readonly detail: string;
    }
  | {
      readonly type: "flagSet";
      readonly actor: EntityId;
      readonly at: number;
      readonly key: string;
      readonly value: FlagValue;
    }
  | {
      readonly type: "scriptItemChanged";
      readonly actor: EntityId;
      readonly at: number;
      readonly item: ItemTemplateId;
      readonly delta: number;
    }
  | {
      readonly type: "factLearned";
      readonly actor: EntityId;
      readonly at: number;
      readonly person: PersonId;
      readonly fact: string;
    }
  | {
      readonly type: "weaknessLearned";
      readonly actor: EntityId;
      readonly at: number;
      readonly creature: TemplateId;
      readonly zone: ZoneId;
    }
  | {
      readonly type: "triggered";
      readonly actor: EntityId;
      readonly at: number;
      readonly trigger: string;
    }
  | {
      readonly type: "interacted";
      readonly actor: EntityId;
      readonly at: number;
      readonly object: ObjectId;
      readonly position: Point;
    }
  | {
      readonly type: "doorLockChanged";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
      readonly locked: boolean;
    }
  | {
      readonly type: "effectApplied" | "effectExpired";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly effectId: EffectId;
      readonly stacks: number;
    }
  | {
      readonly type: "effectDamage";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly cause: EffectId | PsiAbilityId | ItemTemplateId;
      readonly source?: EntityId;
      readonly hpLost?: number;
      readonly amount: number;
    }
  | {
      readonly type: "actorHealed";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly amount: number;
    }
  | {
      readonly type: "psiUsed";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly ability: PsiAbilityId;
      readonly target?: Point;
    }
  | (LineOfFire & {
      readonly type: "shotFired";
      readonly actor: EntityId;
      readonly at: number;
      readonly shooter: Combatant;
      readonly weapon: ItemTemplateId;
      readonly hit?: true;
    })
  | {
      readonly type: "explosion";
      readonly actor: EntityId;
      readonly at: number;
      readonly center: Point;
      readonly rings: readonly (readonly Point[])[];
      readonly destroyed: number;
    }
  | {
      readonly type: "blastDamage";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly amount: number;
      readonly cause: BlastCause;
      readonly hpLost?: number;
    }
  | {
      readonly type: "terrainDestroyed";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
      readonly loudness?: number;
    }
  | {
      readonly type: "fixtureStruck";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
      readonly nameKey: string;
      readonly broken: boolean;
    }
  | {
      readonly type: "electricDischarge";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
      readonly cells: readonly Point[];
    }
  | {
      readonly type: "partitionStruck";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
      readonly broken: boolean;
    }
  | {
      readonly type: "weaponReloadStarted";
      readonly actor: EntityId;
      readonly at: number;
    }
  | {
      readonly type: "weaponMisfired";
      readonly actor: EntityId;
      readonly at: number;
      readonly owner: Combatant;
      readonly item: ItemTemplateId;
    }
  | {
      /** The hero has cleaned a weapon with a kit. */
      readonly type: "weaponCleaned";
      readonly actor: EntityId;
      readonly at: number;
      readonly item: ItemTemplateId;
    }
  | {
      readonly type: "weaponReloaded" | "weaponUnloaded";
      readonly actor: EntityId;
      readonly at: number;
      readonly owner: Combatant;
      readonly item: ItemTemplateId;
      readonly count: number;
      readonly loaded: number;
    }
  | {
      readonly type: "weaponFitted" | "weaponUnfitted";
      readonly actor: EntityId;
      readonly at: number;
      readonly owner: Combatant;
      readonly item: ItemTemplateId;
      readonly part: ItemTemplateId;
      /** Rounds that no longer fit once a long magazine came off, back in the bag. */
      readonly spilled?: number;
    }
  | {
      readonly type:
        "itemPickedUp" | "itemDropped" | "itemEquipped" | "itemUnequipped" | "itemUsed";
      readonly actor: EntityId;
      readonly at: number;
      readonly owner: Combatant;
      readonly item: ItemTemplateId;
      readonly count: number;
    }
  | {
      readonly type: "itemThrown";
      readonly actor: EntityId;
      readonly at: number;
      readonly owner: Combatant;
      readonly item: ItemTemplateId;
      readonly count: number;
      readonly trajectory: readonly Point[];
      readonly device?: EntityId;
      readonly fuseAt?: number;
    }
  | {
      readonly type: "ordnanceFailed";
      readonly actor: EntityId;
      readonly at: number;
      readonly item: ItemTemplateId;
      /**
       * A grenade that never went off, a mine that clicked under a foot or did not get ready, one
       * that went off in the hand or under the fingers of who was taking it out.
       */
      readonly failure: "dud" | "click" | "noArm" | "inHand" | "disarm";
      readonly position: Point;
    }
  | {
      readonly type: "mineLaid";
      readonly actor: EntityId;
      readonly at: number;
      readonly item: ItemTemplateId;
      readonly owner: Combatant;
      readonly position: Point;
    }
  | {
      readonly type: "mineTriggered";
      readonly actor: EntityId;
      readonly at: number;
      readonly item: ItemTemplateId;
      readonly subject: Combatant;
    }
  | {
      readonly type: "mineDisarmed";
      readonly actor: EntityId;
      readonly at: number;
      readonly item: ItemTemplateId;
      readonly position: Point;
      /** Taken out, taken out as mere iron, or still there and touchier than before. */
      readonly outcome: "safe" | "spoiled" | "held";
    }
  | {
      readonly type: "mineNoticed";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
    }
  | {
      readonly type: "mineSidestepped";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
      /** Whether the mine was known before the step. */
      readonly noticed: boolean;
    }
  | {
      readonly type: "actorMoved";
      readonly actor: EntityId;
      readonly at: number;
      readonly from: Point;
      readonly to: Point;
      readonly walked?: true;
    }
  | { readonly type: "actorWaited"; readonly actor: EntityId; readonly at: number }
  | {
      readonly type: "actorRested" | "actorStaggered" | "actorFellAsleep";
      readonly actor: EntityId;
      readonly at: number;
    }
  | {
      readonly type: "badgesCopied";
      readonly actor: EntityId;
      readonly at: number;
      readonly item: ItemId;
      readonly added: number;
      readonly unreadable: number;
    }
  | {
      readonly type: "memoOpened";
      readonly actor: EntityId;
      readonly at: number;
      readonly topic: string;
    }
  | {
      readonly type: "stationHeard";
      readonly actor: EntityId;
      readonly at: number;
      readonly station: string;
    }
  | {
      readonly type: "lockInspected";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
    }
  | {
      readonly type: "badgeRejected";
      readonly actor: EntityId;
      readonly at: number;
      readonly reason: "denied" | "unreadable";
    }
  | {
      readonly type: "doorOpened" | "doorClosed" | "doorForced";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
    }
  | {
      readonly type: "actorSpawned";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
    }
  | (AttackEvent & {
      readonly type: "attackMissed";
      /** What the bullet has hit instead: the furniture the target hides behind. */
      readonly cover?: { readonly position: Point; readonly nameKey: string };
    })
  | (AttackEvent & { readonly type: "attackAimed"; readonly stacks: number })
  | (AttackEvent & {
      readonly type: "damageTaken";
      readonly amount: number;
      readonly verbKey: string;
      readonly weapon?: ItemTemplateId;
      readonly hpLost?: number;
      readonly quality: HitQuality;
      readonly zone?: { readonly id: ZoneId; readonly nameKey: string };
    })
  | {
      readonly type: "woundInflicted";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly zone: string;
      readonly severity: WoundSeverity;
      readonly effectId: EffectId;
      readonly source?: EntityId;
    }
  | {
      readonly type: "woundTreated";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly treatment: Treatment;
      readonly zone?: string;
    }
  | {
      readonly type: "attackPrepared" | "specialReleased";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly cells: readonly Point[];
      readonly cueKey: string;
      readonly threatensPlayer: boolean;
    }
  | {
      readonly type: "moraleChanged";
      readonly actor: EntityId;
      readonly at: number;
      readonly subject: Combatant;
      readonly outcome: Morale;
      readonly victor?: EntityId;
      readonly xp: number;
    }
  | {
      readonly type: "actorDied";
      readonly actor: EntityId;
      readonly at: number;
      readonly fallen: Combatant;
      readonly cause?: DamageCause;
      readonly maximumHealth?: number;
      readonly killer?: EntityId;
      readonly creditedTo?: EntityId;
      readonly partyLeader?: EntityId;
      readonly awardedXp?: number;
      readonly faction?: import("../core/ids").FactionId;
    }
  | {
      readonly type: "xpGained";
      readonly actor: EntityId;
      readonly at: number;
      readonly amount: number;
    }
  | {
      readonly type: "levelUp";
      readonly actor: EntityId;
      readonly at: number;
      readonly level: number;
      readonly points: number;
    }
  | {
      readonly type: "skillPointSpent";
      readonly actor: EntityId;
      readonly at: number;
      readonly attribute: Attribute;
      readonly value: number;
    }
  | { readonly type: "playerDied"; readonly actor: EntityId; readonly at: number }
  | {
      readonly type: "threatSpotted";
      readonly actor: EntityId;
      readonly at: number;
      readonly threat: Combatant;
      readonly otherThreats?: readonly Combatant[];
      readonly preparing?: readonly Combatant[];
      readonly interrupting?: "sleep" | "rest";
    }
  | {
      readonly type: "actorFled";
      readonly actor: EntityId;
      readonly at: number;
      readonly runner: Combatant;
    }
  | {
      readonly type: "locationEntered";
      readonly location: LocationId;
      readonly actor: EntityId;
      readonly at: number;
      readonly regenerated?: true;
    };
