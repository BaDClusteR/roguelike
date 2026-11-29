import type { Direction, Point } from "../core/geometry";
import type { EntityId, TemplateId } from "../core/ids";
import type { EquipSlot, ItemId, ItemTemplateId } from "../state/items";

export type BodyCommand =
  | {
      readonly type: "move";
      readonly actor: EntityId;
      readonly direction: Direction;
      readonly intent?: "flee";
    }
  | { readonly type: "wait"; readonly actor: EntityId }
  | { readonly type: "attack"; readonly actor: EntityId; readonly target: EntityId }
  | { readonly type: "fire"; readonly actor: EntityId; readonly target: EntityId | Point }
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
  | { readonly type: "unequip"; readonly actor: EntityId; readonly slot: EquipSlot };

export type TurnCommand = BodyCommand | InventoryCommand;

export type DevCommand =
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
  | { readonly type: "dev.advanceTime"; readonly actor: EntityId; readonly ticks: number }
  | { readonly type: "dev.setInvulnerable"; readonly actor: EntityId; readonly enabled: boolean }
  | { readonly type: "dev.reveal"; readonly actor: EntityId };

export type Command = TurnCommand | DevCommand;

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
  | "command.outOfReach"
  | "command.noRangedWeapon"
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
  | "command.idExhausted";

export interface RejectedCommand {
  readonly ok: false;
  readonly reason: RejectReason;
}
