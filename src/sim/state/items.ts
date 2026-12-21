import type { StaffRef, TraceDocument } from "../world/traces";

export type ItemId = number;
export type ItemTemplateId = `item.${string}`;

export const EQUIP_SLOTS = ["hand", "body", "light", "belt"] as const;
export type EquipSlot = (typeof EQUIP_SLOTS)[number];

export interface BadgeCopy extends StaffRef {
  readonly barcode: string;
  readonly revision: number;
}

export interface ItemInstance {
  badgeCopies?: readonly BadgeCopy[];
  readonly readable?: TraceDocument;
  readonly staff?: StaffRef;
  readonly access?: string;
  charred?: true;
  protectedBadge?: true;
  readonly id: ItemId;
  readonly templateId: ItemTemplateId;
  count: number;
  loaded?: number;
  lit?: true;
  /** How old the iron of a weapon is, from 0 to 100, see rules/rust.ts. */
  age?: number;
  /** Parts screwed onto a gun, one per slot, in the order they were fitted. */
  fittings?: readonly ItemTemplateId[];
}

export interface ItemStack {
  readonly templateId: ItemTemplateId;
  readonly count: number;
  readonly loaded?: number;
  readonly age?: number;
  readonly fittings?: readonly ItemTemplateId[];
}

export function isItemTemplateId(id: unknown): id is ItemTemplateId {
  return typeof id === "string" && /^item\.[^.\s][^\s]*$/u.test(id);
}

export function isEquipSlot(value: unknown): value is EquipSlot {
  return EQUIP_SLOTS.some((slot) => slot === value);
}
