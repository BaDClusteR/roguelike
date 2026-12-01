import { itemsNeeded } from "../rules/items";
import { isScriptKey } from "../script/types";
import type { ContentRegistry } from "../templates";

export function validateTrade(content: ContentRegistry): void {
  const trade = content.trade;
  if (!trade) {
    return;
  }
  const currency = content.items?.[trade.currency];
  if (
    currency?.kind !== "misc" ||
    !currency.stackable ||
    currency.weight !== 0 ||
    currency.value !== undefined
  ) {
    throw new Error("Trade currency must be a weightless stackable item without a sale value.");
  }
  for (const [id, shop] of Object.entries(trade.merchants)) {
    if (
      !shop ||
      !isScriptKey(id) ||
      !id.startsWith("merchant.") ||
      !Number.isSafeInteger(shop.markup) ||
      shop.markup < 100 ||
      !Number.isSafeInteger(shop.markdown) ||
      shop.markdown < 1 ||
      shop.markdown > 100 ||
      !Number.isSafeInteger(shop.period) ||
      shop.period < 1 ||
      !Number.isSafeInteger(shop.wallet) ||
      shop.wallet < 0 ||
      shop.stock.some(
        ({ item, minimum, maximum }) =>
          item === trade.currency ||
          !content.items?.[item]?.value ||
          !Number.isSafeInteger(minimum) ||
          minimum < 0 ||
          !Number.isSafeInteger(maximum) ||
          maximum < minimum,
      )
    ) {
      throw new Error(`Invalid merchant template ${id}.`);
    }
    for (const { item } of shop.stock) {
      itemsNeeded(content, { templateId: item, count: 1 });
    }
  }
  for (const item of Object.values(content.items ?? {})) {
    if (item?.value !== undefined && (!Number.isSafeInteger(item.value) || item.value < 1)) {
      throw new Error(`Invalid price for ${item.id}.`);
    }
  }
  for (const creature of Object.values(content.creatures)) {
    if (creature?.merchant && !trade.merchants[creature.merchant]) {
      throw new Error(`Unknown merchant template for ${creature.id}.`);
    }
  }
}
