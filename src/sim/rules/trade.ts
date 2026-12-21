import type { RejectReason } from "../commands/command";
import type { DeepReadonly } from "../state/readonly";
import type { CoreState, Entity } from "../state/state";
import type { ItemInstance } from "../state/items";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import type { Baskets, MerchantTemplate, TradeLine } from "../trade/types";
import { carryingCapacity } from "./combat";
import { ammoAvailable, inventoryWeight, stashItem } from "./items";
import { reputation } from "./reputation";
import { agedValue } from "./rust";

export function prices(base: number, shop: MerchantTemplate, standing: number) {
  const rep = Math.max(-100, Math.min(100, standing));
  const buy = Math.max(base + 1, Math.ceil((base * shop.markup * (1000 - 2 * rep)) / 100000));
  const sell = Math.min(
    base,
    Math.max(1, Math.floor((base * shop.markdown * (1000 + 2 * rep)) / 100000)),
  );
  return { buy, sell };
}

export function merchantTemplate(content: ContentRegistry, npc: DeepReadonly<Entity>) {
  const id = npc.merchant?.templateId ?? creatureTemplate(content, npc.templateId)?.merchant;
  return id ? content.trade?.merchants[id] : undefined;
}

export function merchantPrices(
  content: ContentRegistry,
  core: DeepReadonly<CoreState>,
  npc: DeepReadonly<Entity>,
  item: Pick<ItemInstance, "templateId" | "age">,
) {
  const shop = merchantTemplate(content, npc);
  const value = content.items?.[item.templateId]?.value;
  if (shop && value) {
    const base = agedValue(value, item);
    return prices(base, shop, npc.faction ? reputation(core, npc.faction) : 0);
  }
}

export function offeredItems(
  content: ContentRegistry,
  owner: DeepReadonly<Entity>,
  shop: MerchantTemplate | undefined,
  side: keyof Baskets,
) {
  const equipped = Object.values(owner.equipment ?? {});
  return (owner.inventory?.items ?? []).filter((item) => {
    const template = content.items?.[item.templateId];
    if (!shop) {
      return !!template;
    }
    return (
      template?.value &&
      item.templateId !== content.trade?.currency &&
      !equipped.includes(item.id) &&
      (side === "buy" || shop.buys.includes(template.kind))
    );
  });
}

interface TradeSummary {
  readonly cost: number;
  readonly income: number;
  readonly playerMoney: number;
  readonly merchantMoney: number;
}

export type TradePreview =
  | {
      readonly ok: true;
      readonly summary: TradeSummary;
      readonly player: ItemInstance[];
      readonly merchant: ItemInstance[];
      readonly nextId: number;
    }
  | { readonly ok: false; readonly reason: RejectReason; readonly summary: TradeSummary };

export function prepareTrade(
  content: ContentRegistry,
  core: DeepReadonly<CoreState>,
  player: DeepReadonly<Entity>,
  npc: DeepReadonly<Entity>,
  baskets: Baskets,
  exchange = false,
  onFloor = false,
): TradePreview {
  const settings = content.trade;
  const shop = exchange ? undefined : merchantTemplate(content, npc);
  const currency = exchange ? undefined : settings?.currency;
  const summary = {
    cost: 0,
    income: 0,
    playerMoney: currency ? ammoAvailable(player, currency) : 0,
    merchantMoney: currency ? ammoAvailable(npc, currency) : 0,
  };
  function failed(reason: RejectReason): TradePreview {
    return { ok: false, reason, summary };
  }
  if (!exchange && (!shop || !currency)) {
    return failed("command.noTrade");
  }
  if (baskets.buy.length + baskets.sell.length === 0) {
    return failed("command.tradeEmpty");
  }
  function read(lines: readonly TradeLine[], owner: DeepReadonly<Entity>, side: keyof Baskets) {
    const available = offeredItems(content, owner, shop, side);
    const entries = new Map<number, { item: DeepReadonly<ItemInstance>; count: number }>();
    for (const { item, count } of lines) {
      const stack = available.find(({ id }) => id === item);
      if (
        !stack ||
        entries.has(item) ||
        !Number.isSafeInteger(count) ||
        count < 1 ||
        count > stack.count
      ) {
        return;
      }
      entries.set(item, { item: stack, count });
    }
    return entries;
  }
  const purchase = read(baskets.buy, npc, "buy");
  const sale = read(baskets.sell, player, "sell");
  if (!purchase || !sale) {
    return failed("command.tradeItem");
  }
  if (shop) {
    for (const { item, count } of purchase.values()) {
      summary.cost += merchantPrices(content, core, npc, item)!.buy * count;
    }
    for (const { item, count } of sale.values()) {
      summary.income += merchantPrices(content, core, npc, item)!.sell * count;
    }
  }
  const net = summary.cost - summary.income;
  if (![summary.cost, summary.income].every(Number.isSafeInteger)) {
    return failed("command.invalidCount");
  }
  if (net > summary.playerMoney) {
    return failed("command.tradePlayerFunds");
  }
  if (-net > summary.merchantMoney) {
    return failed("command.tradeMerchantFunds");
  }

  let nextId = core.nextId;
  const playerItems = (player.inventory?.items ?? []).map((item) => ({ ...item }));
  const merchantItems = (npc.inventory?.items ?? []).map((item) => ({ ...item }));
  function transfer(from: ItemInstance[], to: ItemInstance[], id: number, count: number): void {
    const index = from.findIndex((stack) => stack.id === id);
    const stack = from[index]!;
    const whole = count === stack.count;
    if (whole) {
      from.splice(index, 1);
    } else {
      stack.count -= count;
    }
    stashItem(content, to, { ...stack, id: whole ? id : nextId++, count });
  }
  // Withdraw both sides first so a stack merge cannot change which units are withdrawn.
  const withdrawals: { to: ItemInstance[]; items: ItemInstance[] }[] = [];
  for (const [entries, from, to] of [
    [purchase, merchantItems, playerItems],
    [sale, playerItems, merchantItems],
  ] as const) {
    const items: ItemInstance[] = [];
    for (const { item, count } of entries.values()) {
      transfer(from, items, item.id, count);
    }
    withdrawals.push({ items, to });
  }
  for (const { items, to } of withdrawals) {
    for (const item of items) {
      stashItem(content, to, item);
    }
  }
  if (net !== 0) {
    const from = net > 0 ? playerItems : merchantItems;
    const to = net > 0 ? merchantItems : playerItems;
    let remaining = Math.abs(net);
    for (const stack of [...from]) {
      if (stack.templateId !== currency || remaining === 0) {
        continue;
      }
      const count = Math.min(remaining, stack.count);
      transfer(from, to, stack.id, count);
      remaining -= count;
    }
  }
  if (
    !Number.isSafeInteger(nextId) ||
    [...playerItems, ...merchantItems].some(({ count }) => !Number.isSafeInteger(count))
  ) {
    return failed("command.idExhausted");
  }
  if (
    inventoryWeight(content, { inventory: { items: playerItems } }) >
      carryingCapacity(content, player) ||
    (exchange &&
      !onFloor &&
      inventoryWeight(content, { inventory: { items: merchantItems } }) >
        carryingCapacity(content, npc))
  ) {
    return failed("command.tooHeavy");
  }
  summary.playerMoney -= net;
  summary.merchantMoney += net;
  return { ok: true, summary, player: playerItems, merchant: merchantItems, nextId };
}
