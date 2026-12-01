import type { TradeSettings } from "../sim/trade/types";

export const trade = {
  currency: "item.token",
  merchants: {
    "merchant.settlement": {
      markup: 145,
      markdown: 60,
      wallet: 50,
      period: 360000,
      buys: ["misc", "melee", "ranged", "armor"],
      stock: [
        { item: "item.ammo", minimum: 2, maximum: 4 },
        { item: "item.shell", minimum: 1, maximum: 3 },
        { item: "item.medkit", minimum: 1, maximum: 2 },
        { item: "item.cannedFood", minimum: 2, maximum: 4 },
        { item: "item.knife", minimum: 1, maximum: 1 },
        { item: "item.pistol", minimum: 1, maximum: 1 },
      ],
    },
    "merchant.scrap": {
      markup: 185,
      markdown: 38,
      wallet: 28,
      period: 540000,
      buys: ["misc", "melee", "armor"],
      stock: [
        { item: "item.pipe", minimum: 1, maximum: 1 },
        { item: "item.cannedFood", minimum: 1, maximum: 2 },
        { item: "item.shell", minimum: 0, maximum: 2 },
      ],
    },
  },
} as const satisfies TradeSettings;
