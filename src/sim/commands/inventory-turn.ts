import type { GameEvent } from "../events/event";
import { carryingCapacity } from "../rules/combat";
import {
  inventoryWeight,
  itemSlot,
  itemWeight,
  placeItem,
  slotItem,
  stashItem,
} from "../rules/items";
import { EQUIP_SLOTS } from "../state/items";
import type { ItemInstance } from "../state/items";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { combatant } from "./actor-death";
import type { InventoryCommand, RejectedCommand } from "./command";

type ItemEvent = "itemPickedUp" | "itemDropped" | "itemEquipped" | "itemUnequipped";
type InventoryResult = { ok: true; events: GameEvent[] } | RejectedCommand;

export function executeInventory(
  state: GameView,
  content: ContentRegistry,
  actor: Actor,
  command: InventoryCommand,
): InventoryResult {
  const { position, equipment } = actor;
  if (!position) {
    return { ok: false, reason: "command.noPosition" };
  }
  const finish = (type: ItemEvent, item: ItemInstance): InventoryResult => ({
    ok: true,
    events: [
      {
        type,
        actor: actor.id,
        owner: combatant(actor, position),
        at: state.core.time,
        item: item.templateId,
        count: item.count,
      },
    ],
  });
  const items = actor.inventory?.items ?? [];
  const item = "item" in command ? items.find((entry) => entry.id === command.item) : undefined;
  switch (command.type) {
    case "pickUp": {
      const floor = state.location.entities[command.item];
      const incoming = floor?.item;
      if (!incoming || floor.position?.x !== position.x || floor.position.y !== position.y) {
        return { ok: false, reason: "command.noItem" };
      }
      const template = content.items?.[incoming.templateId];
      if (!template) {
        return { ok: false, reason: "command.unknownItem" };
      }
      const weight = itemWeight(content, incoming);
      if (inventoryWeight(content, actor) + weight > carryingCapacity(content, actor)) {
        return { ok: false, reason: "command.tooHeavy" };
      }
      stashItem(content, (actor.inventory ??= { items }).items, incoming);
      delete state.location.entities[command.item];
      return finish("itemPickedUp", incoming);
    }
    case "drop": {
      if (!item) {
        return { ok: false, reason: "command.noItem" };
      }
      const count = command.count ?? item.count;
      if (!Number.isSafeInteger(count) || count < 1 || count > item.count) {
        return { ok: false, reason: "command.invalidCount" };
      }
      let dropped = item;
      if (count === item.count) {
        items.splice(items.indexOf(item), 1);
        for (const slot of EQUIP_SLOTS) {
          if (equipment?.[slot] === item.id) {
            delete equipment[slot];
          }
        }
      } else {
        if (!Number.isSafeInteger(state.core.nextId + 1)) {
          return { ok: false, reason: "command.idExhausted" };
        }
        dropped = { ...item, id: state.core.nextId, count };
        state.core.nextId += 1;
        item.count -= count;
      }
      placeItem(content, state.location, position, dropped);
      return finish("itemDropped", dropped);
    }
    case "equip": {
      if (!item) {
        return { ok: false, reason: "command.noItem" };
      }
      const template = content.items?.[item.templateId];
      if (!template || itemSlot(template) !== command.slot) {
        return { ok: false, reason: "command.wrongSlot" };
      }
      if (equipment?.[command.slot] === item.id) {
        return { ok: false, reason: "command.alreadyEquipped" };
      }
      (actor.equipment ??= {})[command.slot] = item.id;
      return finish("itemEquipped", item);
    }
    case "unequip": {
      const equipped = slotItem(actor, command.slot);
      if (!equipment || !equipped) {
        return { ok: false, reason: "command.noItem" };
      }
      delete equipment[command.slot];
      return finish("itemUnequipped", equipped);
    }
  }
}
