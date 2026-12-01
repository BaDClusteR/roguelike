import type { GameEvent } from "../events/event";
import { merchantTemplate, prepareTrade } from "../rules/trade";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { RejectedCommand, TradeCommand } from "./command";

export function executeTrade(
  player: Actor,
  command: TradeCommand | { type: "endInteraction" },
  state: GameView,
  content: ContentRegistry,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  const { core, location } = state;
  const interaction = core.interaction;
  if (interaction?.kind !== "trade") {
    return { ok: false, reason: "command.noTrade" };
  }
  const event = { at: core.time, actor: player.id, merchant: interaction.merchantId };
  if (command.type === "endInteraction") {
    delete core.interaction;
    return { ok: true, events: [{ type: "tradeEnded", ...event }] };
  }
  const merchant = location.entities[interaction.merchantId];
  if (!merchant?.actor || !merchantTemplate(content, merchant)) {
    return { ok: false, reason: "command.noTrade" };
  }
  const deal = prepareTrade(content, core, player, merchant, command);
  if (!deal.ok) {
    return { ok: false, reason: deal.reason };
  }
  player.inventory = { items: deal.player };
  merchant.inventory = { items: deal.merchant };
  core.nextId = deal.nextId;
  return {
    ok: true,
    events: [
      {
        type: "tradeCompleted",
        ...event,
        cost: deal.summary.cost,
        proceeds: deal.summary.income,
      },
    ],
  };
}
