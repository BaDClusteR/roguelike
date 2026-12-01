import type { Direction, Point } from "../core/geometry";
import type { EntityId, FactionId, LocationId, TemplateId } from "../core/ids";
import type { QuestEffect, QuestId } from "../quests/types";
import type { Baskets } from "../trade/types";
import type { DialogId } from "../dialog/types";
import type { FlagValue } from "../script/types";
import type { EffectId, PsiAbilityId } from "../state/effects";
import type { EquipSlot, ItemId, ItemTemplateId } from "../state/items";
import type { Attribute } from "../state/progression";
import type { WoundSeverity, ZoneId } from "../state/wounds";

export type BodyCommand =
  | {
      readonly type: "move";
      readonly actor: EntityId;
      readonly direction: Direction;
      readonly intent?: "flee";
    }
  | { readonly type: "wait"; readonly actor: EntityId }
  | { readonly type: "rest"; readonly actor: EntityId }
  | {
      readonly type: "attack";
      readonly actor: EntityId;
      readonly target: EntityId;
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
  | { readonly type: "pickUp"; readonly actor: EntityId; readonly item: ItemId }
  | {
      readonly type: "drop";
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
  | { readonly type: "unload"; readonly actor: EntityId; readonly item?: ItemId };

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
export type SpendSkillPointCommand = {
  readonly type: "spendSkillPoint";
  readonly actor: EntityId;
  readonly attribute: Attribute;
};

export type DoorCommand = {
  readonly type: "openDoor" | "closeDoor" | "forceDoor";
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
  | DoorCommand
  | SpendSkillPointCommand;

export type TravelCommand = { readonly type: "travel"; readonly actor: EntityId };
export type DevWorldCommand =
  | { readonly type: "dev.goto"; readonly actor: EntityId; readonly location: LocationId }
  | { readonly type: "dev.regen"; readonly actor: EntityId };

export type TradeCommand = Baskets & { readonly type: "tradeCommit"; readonly actor: EntityId };

export type DialogCommand =
  | { readonly type: "talk"; readonly actor: EntityId; readonly target: EntityId }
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
    command.type === "talk" || command.type === "dialogChoose" || command.type === "endInteraction"
  );
}

export type ReadQuestCommand = {
  readonly type: "readQuest";
  readonly actor: EntityId;
  readonly quest: QuestId;
};

export type DevCommand =
  | {
      readonly type: "dev.quest";
      readonly actor: EntityId;
      readonly effect: Exclude<QuestEffect, { type: "journalEntry" }>;
    }
  | DevDialogCommand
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
  | { readonly type: "dev.setInvulnerable"; readonly actor: EntityId; readonly enabled: boolean }
  | { readonly type: "dev.reveal"; readonly actor: EntityId };

export type Command =
  TurnCommand | TravelCommand | DialogCommand | TradeCommand | ReadQuestCommand | DevCommand;

export function isDevCommand(command: Command): command is DevCommand {
  return command.type.startsWith("dev.");
}

export type RejectReason =
  | "command.notPlayer"
  | "command.notYourTurn"
  | "command.inProgress"
  | "command.noPosition"
  | "command.outsideMap"
  | "command.blockedTile"
  | "command.occupied"
  | "command.noTarget"
  | "command.invalidZone"
  | "command.cannotGrip"
  | "command.noTreatment"
  | "command.restThreat"
  | "command.aimMax"
  | "command.invalidStat"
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
  | "command.emptyMagazine"
  | "command.magazineFull"
  | "command.noAmmo"
  | "command.noItem"
  | "command.invalidCount"
  | "command.wrongSlot"
  | "command.alreadyEquipped"
  | "command.tooHeavy"
  | "command.unknownItem"
  | "command.playerDead"
  | "command.devDisabled"
  | "command.unknownTemplate"
  | "command.invalidHealth"
  | "command.invalidTime"
  | "command.notConsumable"
  | "command.unknownEffect"
  | "command.unknownAbility"
  | "command.noPsi"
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
  | "command.noDoor"
  | "command.noInteraction"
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
  | "command.dialogUnavailable"
  | "command.dialogChoiceUnavailable"
  | "command.invalidReputation"
  | "command.idExhausted";

export interface RejectedCommand {
  readonly ok: false;
  readonly reason: RejectReason;
  readonly messageKey?: string;
}
