import type { GameEvent } from "../events/event";
import { merchantTemplate, prepareTrade } from "../rules/trade";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { RejectedCommand, TradeCommand } from "./command";
import { chebyshevDistance } from "../core/geometry";
import { EQUIP_SLOTS } from "../state/items";

export function executeTrade(
  player: Actor,
  command: TradeCommand | { type: "endInteraction" },
  state: GameView,
  content: ContentRegistry,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  const { core, location } = state;
  const interaction = core.interaction;
  const transferring = command.type === "transferItems";
  if (transferring) {
    const companion = location.entities[command.target];
    if (
      (interaction && (interaction.kind !== "transfer" || interaction.npcId !== command.target)) ||
      (!companion?.container &&
        (!companion?.actor || companion.companion?.leaderId !== player.id)) ||
      (companion?.container && interaction?.kind !== "transfer") ||
      !player.position ||
      !companion?.position ||
      chebyshevDistance(player.position, companion.position) > 1 ||
      (!companion.container && chebyshevDistance(player.position, companion.position) === 0)
    ) {
      return { ok: false, reason: "command.noCompanion" };
    }
    const deal = prepareTrade(content, core, player, companion, command, true);
    if (!deal.ok) {
      return { ok: false, reason: deal.reason };
    }
    player.inventory = { items: deal.player };
    companion.inventory = { items: deal.merchant };
    for (const entity of [player, companion]) {
      for (const slot of EQUIP_SLOTS) {
        if (
          entity.equipment?.[slot] !== undefined &&
          !entity.inventory?.items.some(({ id }) => id === entity.equipment?.[slot])
        ) {
          delete entity.equipment[slot];
          if (slot === "hand" && entity.combat) {
            delete entity.combat.aim;
            delete entity.combat.preparation;
          }
        }
      }
    }
    core.nextId = deal.nextId;
    return {
      ok: true,
      events: [{ type: "itemsTransferred", actor: player.id, at: core.time, target: companion.id }],
    };
  }
  if (interaction?.kind === "transfer" && command.type === "endInteraction") {
    delete core.interaction;
    return { ok: true, events: [] };
  }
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
