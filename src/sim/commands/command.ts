import type { Direction, Point } from "../core/geometry";
import type { EntityId, FactionId, LocationId, TemplateId } from "../core/ids";
import type { QuestEffect, QuestId } from "../quests/types";
import type { Baskets } from "../trade/types";
import type { DialogId } from "../dialog/types";
import type { FlagValue } from "../script/types";
import type { EffectId, PsiAbilityId } from "../state/effects";
import type { EquipSlot, ItemId, ItemTemplateId } from "../state/items";
import type { Attribute } from "../state/progression";
import type { RadioBandId } from "../rules/radio";
import type { WoundSeverity, ZoneId } from "../state/wounds";
import type { TerminalId } from "../terminal/types";

export type BodyCommand =
  | { readonly type: "swap"; readonly actor: EntityId; readonly target: EntityId }
  | {
      readonly type: "move";
      readonly actor: EntityId;
      readonly direction: Direction;
      readonly intent?: "flee";
    }
  | { readonly type: "wait"; readonly actor: EntityId }
  | {
      readonly type: "shout";
      readonly actor: EntityId;
      readonly alarm?: true;
      readonly warning?: string;
    }
  | {
      readonly type: "rest";
      readonly actor: EntityId;
      readonly minutes?: number;
      readonly untilRecovered?: true;
    }
  | { readonly type: "sleep"; readonly actor: EntityId }
  | { readonly type: "toggleLight"; readonly actor: EntityId }
  | {
      readonly type: "attack";
      readonly actor: EntityId;
      readonly target: EntityId | Point;
      readonly zone?: ZoneId;
    }
  | { readonly type: "aim"; readonly actor: EntityId; readonly target: EntityId }
  | { readonly type: "prepareAttack"; readonly actor: EntityId; readonly target: Point }
  | { readonly type: "releaseAttack"; readonly actor: EntityId }
  | {
      readonly type: "fire";
      readonly actor: EntityId;
      readonly target: EntityId | Point;
      readonly zone?: ZoneId;
    }
  | { readonly type: "reload"; readonly actor: EntityId };

export type InventoryCommand =
  | {
      readonly type: "copyBadges";
      readonly actor: EntityId;
      readonly item: ItemId;
      /** One badge within reach instead of everything in the bag. */
      readonly badge?: ItemId;
    }
  | {
      readonly type: "pickUp" | "drop";
      readonly actor: EntityId;
      readonly item: ItemId;
      readonly count?: number;
    }
  | {
      readonly type: "equip";
      readonly actor: EntityId;
      readonly item: ItemId;
      readonly slot: EquipSlot;
    }
  | { readonly type: "unequip"; readonly actor: EntityId; readonly slot: EquipSlot }
  | { readonly type: "unload"; readonly actor: EntityId; readonly item?: ItemId }
  | {
      /** Screws a part from the bag onto a gun in the bag or in the hands. */
      readonly type: "fit";
      readonly actor: EntityId;
      readonly item: ItemId;
      readonly weapon: ItemId;
    }
  | {
      /** Takes a part off a gun and puts it into the bag. */
      readonly type: "unfit";
      readonly actor: EntityId;
      readonly weapon: ItemId;
      readonly part: ItemTemplateId;
    };

export type UseItemCommand = {
  readonly type: "use";
  readonly actor: EntityId;
  readonly item: ItemId;
};
export type UsePsiCommand = {
  readonly type: "usePsi";
  readonly actor: EntityId;
  readonly ability: PsiAbilityId;
  readonly target?: EntityId | Point;
};
export type ThrowCommand = {
  readonly type: "throw";
  readonly actor: EntityId;
  readonly item: ItemId;
  readonly target: Point;
  /**
   * A grenade goes off where it lands instead of after its fuse; a mine is laid under the feet
   * instead of thrown.
   */
  readonly mode?: "impact" | "lay";
};
export type DisarmCommand = {
  readonly type: "disarm";
  readonly actor: EntityId;
  readonly target: Point;
};
export type SpendSkillPointCommand = {
  readonly type: "spendSkillPoint";
  readonly actor: EntityId;
  readonly attribute: Attribute;
};

export type DoorCommand = {
  readonly type: "openDoor" | "closeDoor" | "forceDoor";
  readonly badge?: ItemId;
  readonly copy?: number;
  readonly actor: EntityId;
  readonly target: Point;
};

export type InteractCommand = {
  readonly type: "interact";
  readonly actor: EntityId;
  readonly target: EntityId | Point;
};

export type TurnCommand =
  | InteractCommand
  | BodyCommand
  | InventoryCommand
  | UseItemCommand
  | UsePsiCommand
  | ThrowCommand
  | DisarmCommand
  | DoorCommand
  | SpendSkillPointCommand;

export type TravelCommand = { readonly type: "travel"; readonly actor: EntityId };
export type DevWorldCommand =
  | { readonly type: "dev.goto"; readonly actor: EntityId; readonly location: LocationId }
  | { readonly type: "dev.regen"; readonly actor: EntityId };

export type TradeCommand = Baskets &
  (
    | { readonly type: "tradeCommit"; readonly actor: EntityId }
    | { readonly type: "transferItems"; readonly actor: EntityId; readonly target: EntityId }
  );

export type TerminalCommand =
  | { readonly type: "terminalPassword"; readonly actor: EntityId; readonly password: string }
  | { readonly type: "terminalReadMail"; readonly actor: EntityId; readonly mail: string }
  | {
      readonly type: "terminalAction";
      readonly actor: EntityId;
      readonly action: string;
      readonly confirmed?: true;
    };

export type CameraCommand = {
  readonly type: "cameraTurn";
  readonly actor: EntityId;
  readonly camera: EntityId;
  readonly turn: -1 | 0 | 1 | "observe";
};

export type DevTerminalCommand = {
  readonly type: "dev.terminal";
  readonly actor: EntityId;
  readonly terminal: TerminalId;
};

export type SecurityCommand =
  | { readonly type: "keypadPress"; readonly actor: EntityId; readonly digit: number }
  | { readonly type: "keypadClear"; readonly actor: EntityId; readonly backspace?: true }
  | { readonly type: "keypadSubmit"; readonly actor: EntityId }
  | { readonly type: "hackStart"; readonly actor: EntityId }
  | {
      readonly type: "hackTurn";
      readonly actor: EntityId;
      readonly block: number;
      readonly delta: -1 | 1;
    }
  | { readonly type: "hackShot"; readonly actor: EntityId }
  | { readonly type: "hackGuess"; readonly actor: EntityId; readonly guess: string }
  | {
      readonly type: "hackUseProgram";
      readonly actor: EntityId;
      readonly program: string;
      readonly block: number;
    };

export type DevHackCommand = { readonly type: "dev.hackWin"; readonly actor: EntityId };

export function isSecurityCommand(command: Command): command is SecurityCommand | DevHackCommand {
  return (
    command.type.startsWith("keypad") ||
    command.type.startsWith("hack") ||
    command.type === "dev.hackWin"
  );
}

export type DialogCommand =
  | { readonly type: "talk"; readonly actor: EntityId; readonly target: EntityId }
  | { readonly type: "callWalkie"; readonly actor: EntityId; readonly item: ItemId }
  | {
      readonly type: "dialogChoose";
      readonly actor: EntityId;
      readonly node: string;
      readonly choice: string;
    }
  | { readonly type: "endInteraction"; readonly actor: EntityId };

export type DevDialogCommand = {
  readonly type: "dev.dialog";
  readonly actor: EntityId;
  readonly dialog: DialogId;
};

export function isDialogCommand(command: Command): command is DialogCommand {
  return (
    command.type === "talk" ||
    command.type === "callWalkie" ||
    command.type === "dialogChoose" ||
    command.type === "endInteraction"
  );
}

/** A talk of others was heard to the end. */
export type FinishChatCommand = {
  readonly type: "finishChat";
  readonly actor: EntityId;
  readonly chat: string;
};

/** Marks a topic of the help as read. */
export type ReadMemoCommand = {
  readonly type: "readMemo";
  readonly actor: EntityId;
  readonly topic: string;
};

/** Looks at the display of a badge lock without trying a badge. */
export type InspectLockCommand = {
  readonly type: "inspectLock";
  readonly actor: EntityId;
  readonly target: Point;
};

/** Things in the bag that are switched on or tuned. */
export type DeviceCommand =
  | { readonly type: "startTester"; readonly actor: EntityId; readonly item: ItemId }
  | {
      readonly type: "tuneRadio";
      readonly actor: EntityId;
      readonly item: ItemId;
      readonly band: RadioBandId;
      readonly step: number;
    };

export type ReadQuestCommand = {
  readonly type: "readQuest";
  readonly actor: EntityId;
  readonly quest: QuestId;
};

export type DevCommand =
  | {
      readonly type: "dev.power";
      readonly actor: EntityId;
      readonly circuit: string;
      readonly on: boolean;
    }
  | { readonly type: "dev.revealSites"; readonly actor: EntityId }
  /** Writes down the codes of the locks around, with the names of their rooms or without. */
  | { readonly type: "dev.noteCodes"; readonly actor: EntityId; readonly places: boolean }
  | { readonly type: "dev.memo"; readonly actor: EntityId; readonly open: boolean }
  | { readonly type: "dev.encounter"; readonly actor: EntityId }
  | {
      readonly type: "dev.party";
      readonly actor: EntityId;
      readonly target: EntityId;
      readonly join: boolean;
    }
  | {
      readonly type: "dev.quest";
      readonly actor: EntityId;
      readonly effect: Exclude<
        QuestEffect,
        { type: "journalEntry" | "markEntry" | "setQuestSource" }
      >;
    }
  | DevDialogCommand
  | DevTerminalCommand
  | DevHackCommand
  | { readonly type: "dev.money"; readonly actor: EntityId; readonly count: number }
  | { readonly type: "dev.restock"; readonly actor: EntityId; readonly target: EntityId }
  | {
      readonly type: "dev.reputation";
      readonly actor: EntityId;
      readonly faction: FactionId;
      readonly value: number;
    }
  | DevWorldCommand
  | {
      readonly type: "dev.setFlag";
      readonly actor: EntityId;
      readonly key: string;
      readonly value: FlagValue;
    }
  | { readonly type: "dev.trigger"; readonly actor: EntityId; readonly trigger: string }
  | { readonly type: "dev.giveXp"; readonly actor: EntityId; readonly amount: number }
  | { readonly type: "dev.setLevel"; readonly actor: EntityId; readonly level: number }
  | {
      readonly type: "dev.setStat";
      readonly actor: EntityId;
      readonly attribute: Attribute;
      readonly value: number;
    }
  | {
      readonly type: "dev.effect";
      readonly actor: EntityId;
      readonly effectId: EffectId;
      readonly duration?: number;
    }
  | { readonly type: "dev.bleed"; readonly actor: EntityId; readonly duration: number }
  | {
      readonly type: "dev.wound";
      readonly actor: EntityId;
      readonly target: EntityId;
      readonly severity: WoundSeverity;
      readonly zone: ZoneId;
    }
  | { readonly type: "dev.healWounds"; readonly actor: EntityId }
  | {
      readonly type: "dev.removeEffect";
      readonly actor: EntityId;
      readonly effectId: EffectId | "bleed" | "all";
    }
  | { readonly type: "dev.setPsi"; readonly actor: EntityId; readonly points: number }
  | {
      readonly type: "dev.give";
      readonly actor: EntityId;
      readonly templateId: ItemTemplateId;
      readonly count: number;
    }
  | { readonly type: "dev.teleport"; readonly actor: EntityId; readonly to: Point }
  | {
      readonly type: "dev.spawn";
      readonly actor: EntityId;
      readonly templateId: TemplateId;
      readonly at: Point;
    }
  | {
      readonly type: "dev.setHealth";
      readonly actor: EntityId;
      readonly target: EntityId;
      readonly hp: number;
    }
  | {
      readonly type: "dev.killGroup";
      readonly actor: EntityId;
      readonly scope: "all" | "hostile";
    }
  | { readonly type: "dev.advanceTime"; readonly actor: EntityId; readonly ticks: number }
  | { readonly type: "dev.skipTime"; readonly actor: EntityId; readonly ticks: number }
  | { readonly type: "dev.setTime"; readonly actor: EntityId; readonly minute: number }
  | {
      readonly type: "dev.setNeed";
      readonly actor: EntityId;
      readonly gauge: "satiety" | "rest";
      readonly percent: number;
    }
  | { readonly type: "dev.setInvulnerable"; readonly actor: EntityId; readonly enabled: boolean }
  | { readonly type: "dev.reveal"; readonly actor: EntityId }
  | { readonly type: "dev.noise"; readonly actor: EntityId; readonly loudness: number }
  | {
      readonly type: "dev.boom";
      readonly actor: EntityId;
      readonly position: Point;
      readonly radius: number;
      readonly damage: number;
    }
  | { readonly type: "dev.fullbright"; readonly actor: EntityId; readonly enabled: boolean };

export type ReadCommand = {
  readonly type: "read";
  readonly actor: EntityId;
  readonly target: EntityId;
};

export type Command =
  | ReadCommand
  | TurnCommand
  | TravelCommand
  | DialogCommand
  | TradeCommand
  | TerminalCommand
  | CameraCommand
  | SecurityCommand
  | ReadQuestCommand
  | ReadMemoCommand
  | FinishChatCommand
  | InspectLockCommand
  | DeviceCommand
  | DevCommand;

export function isDevCommand(command: Command): command is DevCommand {
  return command.type.startsWith("dev.");
}

export type RejectReason =
  | "command.noEncounter"
  | "command.noMine"
  | "command.notFitting"
  | "command.doesNotFit"
  | "command.slotTaken"
  | "command.ownMine"
  | "command.deadOrdnance"
  | "command.wrongPassword"
  | "command.npcAsleep"
  | "command.pushBlocked"
  | "command.pushHeavy"
  | "command.noCompanion"
  | "command.companionRefuses"
  | "command.partyFull"
  | "command.partyNoArrival"
  | "command.notPlayer"
  | "command.notYourTurn"
  | "command.inProgress"
  | "command.noPosition"
  | "command.outsideMap"
  | "command.blockedTile"
  | "command.occupied"
  | "command.noTarget"
  | "command.partitionWeapon"
  | "command.noTerminal"
  | "command.noKeypad"
  | "command.keypadLocked"
  | "command.keypadIncomplete"
  | "command.noHack"
  | "command.hackLocked"
  | "command.hackGuess"
  | "command.hackProgram"
  | "command.hackAligned"
  | "command.terminalDenied"
  | "command.terminalUnavailable"
  | "command.terminalDone"
  | "command.terminalConfirmation"
  | "command.invalidZone"
  | "command.cannotGrip"
  | "command.noTreatment"
  | "command.restThreat"
  | "command.noBed"
  | "command.bedTaken"
  | "command.aimMax"
  | "command.invalidStat"
  | "command.invalidNoise"
  | "command.invalidBlast"
  | "command.notVisible"
  | "command.noSpecialAttack"
  | "command.attackPreparing"
  | "command.doorLocked"
  | "command.doorNotLocked"
  | "command.noDoorPerk"
  | "command.outOfReach"
  | "command.noRangedWeapon"
  | "command.notRangedItem"
  | "command.invalidShotTarget"
  | "command.outOfRange"
  | "command.tooFarToAim"
  | "command.emptyMagazine"
  | "command.magazineFull"
  | "command.noAmmo"
  | "command.noBadges"
  | "command.badgesRecorded"
  | "command.badgesUnreadable"
  | "command.noItem"
  | "command.noLight"
  | "command.notThrowable"
  | "command.invalidThrowTarget"
  | "command.invalidCount"
  | "command.wrongSlot"
  | "command.alreadyEquipped"
  | "command.tooHeavy"
  | "command.overloaded"
  | "command.unknownItem"
  | "command.playerDead"
  | "command.devDisabled"
  | "command.unknownTemplate"
  | "command.invalidHealth"
  | "command.invalidTime"
  | "command.notConsumable"
  | "command.notRusty"
  | "command.tooRusty"
  | "command.seized"
  | "command.notAimed"
  | "command.unknownEffect"
  | "command.unknownAbility"
  | "command.noPsi"
  | "command.noNeeds"
  | "command.invalidNeed"
  | "command.invalidPsi"
  | "command.lowPsi"
  | "command.invalidPsiTarget"
  | "command.psiBlocked"
  | "command.noProgression"
  | "command.invalidLevel"
  | "command.invalidExperience"
  | "command.invalidAttribute"
  | "command.noSkillPoints"
  | "command.noExit"
  | "command.unknownLocation"
  | "command.noArrival"
  | "command.cannotRegenerate"
  | "command.noPower"
  | "command.lightNoPower"
  | "command.noMainPower"
  | "command.noDoor"
  | "command.noInteraction"
  | "command.noReadable"
  | "command.interactionUnavailable"
  | "command.invalidFlag"
  | "command.unknownTrigger"
  | "command.doorAlreadyOpen"
  | "command.doorAlreadyClosed"
  | "command.cannotOpenDoor"
  | "command.noQuest"
  | "command.noTrade"
  | "command.tradeEmpty"
  | "command.tradeItem"
  | "command.tradePlayerFunds"
  | "command.tradeMerchantFunds"
  | "command.interactionActive"
  | "command.noTalker"
  | "command.noDialog"
  | "command.walkieSilent"
  | "command.dialogUnavailable"
  | "command.dialogChoiceUnavailable"
  | "command.invalidReputation"
  | "command.idExhausted";

export interface RejectedCommand {
  readonly ok: false;
  readonly reason: RejectReason;
  readonly messageKey?: string;
}
