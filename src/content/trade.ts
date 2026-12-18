import { merchants } from "./characters/merchant/character";
import type { TradeSettings } from "../sim/trade/types";

export const trade = {
  currency: "item.token",
  merchants,
} as const satisfies TradeSettings;
