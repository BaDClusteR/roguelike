import type { StaffRef, TraceDocument } from "../world/traces";

export type ItemId = number;
export type ItemTemplateId = `item.${string}`;

export const EQUIP_SLOTS = ["hand", "body", "light"] as const;
export type EquipSlot = (typeof EQUIP_SLOTS)[number];

export interface ItemInstance {
  readonly readable?: TraceDocument;
  readonly staff?: StaffRef;
  readonly access?: string;
  readonly id: ItemId;
  readonly templateId: ItemTemplateId;
  count: number;
  loaded?: number;
  lit?: true;
}

export interface ItemStack {
  readonly templateId: ItemTemplateId;
  readonly count: number;
  readonly loaded?: number;
}

export function isItemTemplateId(id: unknown): id is ItemTemplateId {
  return typeof id === "string" && /^item\.[^.\s][^\s]*$/u.test(id);
}

export function isEquipSlot(value: unknown): value is EquipSlot {
  return EQUIP_SLOTS.some((slot) => slot === value);
}
