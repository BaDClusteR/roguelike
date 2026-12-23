import { localBadge } from "../rules/badge";
import { combatant } from "./actor-death";
import type { GameEvent } from "../events/event";
import { merchantTemplate, prepareTrade } from "../rules/trade";
import type { Actor, Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { RejectedCommand, TradeCommand } from "./command";
import { chebyshevDistance } from "../core/geometry";
import { heapAt, placeItem } from "../rules/items";
import { EQUIP_SLOTS } from "../state/items";
import { fillBelt } from "./throw";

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
    const target = location.entities[command.target];
    const at =
      interaction?.kind === "transfer" && interaction.pile
        ? (interaction.at ?? target?.position)
        : undefined;
    const pile =
      interaction?.kind === "transfer" && at ? heapAt(location, at, interaction.npcId) : undefined;
    const companion: Entity | typeof pile = pile ?? target;
    if (interaction?.kind === "transfer" && interaction.pile && !pile) {
      return { ok: false, reason: "command.noCompanion" };
    }
    if (
      (interaction &&
        (interaction.kind !== "transfer" ||
          (interaction.npcId !== command.target && pile?.id !== command.target))) ||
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
    if (target?.object && target.object === content.traces?.materials.badgeBox) {
      for (const line of command.sell) {
        const item = player.inventory?.items.find((i) => i.id === line.item);
        if (!item || !localBadge(state, content, item)) {
          return { ok: false, reason: "command.tradeItem" };
        }
      }
    }
    const incoming = command.buy.flatMap((line) => {
      const found = companion?.inventory?.items.find(({ id }) => id === line.item);
      return found ? [found.templateId] : [];
    });
    const deal = prepareTrade(content, core, player, companion, command, true, !!pile);
    if (!deal.ok) {
      return { ok: false, reason: deal.reason };
    }
    player.inventory = { items: deal.player };
    if (pile) {
      for (const { id } of pile.inventory.items) {
        delete location.entities[id];
      }
      for (const item of deal.merchant) {
        placeItem(content, location, pile.position, item);
      }
      // The search stays open on the cell, even with one thing or nothing left there.
      const remaining = heapAt(location, pile.position, pile.id);
      core.interaction = {
        kind: "transfer",
        npcId: remaining.id,
        pile: true,
        at: { ...pile.position },
      };
    } else if (target) {
      target.inventory = { items: deal.merchant };
    }
    for (const entity of pile ? [player] : [player, target!]) {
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
    for (const templateId of incoming) {
      fillBelt(content, player, { templateId });
    }
    core.nextId = deal.nextId;
    const issued = { actor: player.id, at: core.time };
    const events: GameEvent[] = [{ type: "itemsTransferred", ...issued, target: companion.id }];
    if (pile) {
      const owner = combatant(player, player.position);
      for (const line of command.buy) {
        const item = pile.inventory.items.find(({ id }) => id === line.item)!;
        events.push({
          type: "itemPickedUp",
          ...issued,
          owner,
          item: item.templateId,
          count: line.count,
        });
      }
    }
    return { ok: true, events };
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
  const bought = command.buy.flatMap((line) => {
    const found = merchant.inventory?.items.find(({ id }) => id === line.item);
    return found ? [found.templateId] : [];
  });
  const deal = prepareTrade(content, core, player, merchant, command);
  if (!deal.ok) {
    return { ok: false, reason: deal.reason };
  }
  player.inventory = { items: deal.player };
  merchant.inventory = { items: deal.merchant };
  for (const templateId of bought) {
    fillBelt(content, player, { templateId });
  }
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
