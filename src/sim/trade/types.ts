import type { EntityId } from "../core/ids";
import type { ItemId, ItemTemplateId } from "../state/items";
import type { ItemTemplate } from "../templates";

export type MerchantId = `merchant.${string}`;

export interface MerchantState {
  readonly templateId: MerchantId;
  stockedPeriod?: number;
}

export interface TradeInteraction {
  readonly kind: "trade";
  readonly merchantId: EntityId;
}

export interface MerchantTemplate {
  readonly markup: number;
  readonly markdown: number;
  readonly buys: readonly ItemTemplate["kind"][];
  readonly stock: readonly {
    readonly item: ItemTemplateId;
    readonly minimum: number;
    readonly maximum: number;
  }[];
  readonly period: number;
  readonly wallet: number;
}

export interface TradeSettings {
  readonly currency: ItemTemplateId;
  readonly merchants: Readonly<Partial<Record<MerchantId, MerchantTemplate>>>;
}

export interface TradeLine {
  readonly item: ItemId;
  readonly count: number;
}

export interface Baskets {
  readonly buy: readonly TradeLine[];
  readonly sell: readonly TradeLine[];
}
