import { isBadgeCopier, itemsWithinReach, planBadgeCopies } from "../rules/badge";
import type { GameEvent } from "../events/event";
import { canGrip } from "../rules/wounds";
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
import { fillBelt } from "./throw";
import { isDead } from "../rules/ordnance";
import type { ItemInstance, ItemTemplateId } from "../state/items";
import { fittedWeapon, fittingRefusal } from "../rules/fittings";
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
  const fitted = (
    type: "weaponFitted" | "weaponUnfitted",
    gun: ItemInstance,
    part: ItemTemplateId,
    spilled = 0,
  ): InventoryResult => ({
    ok: true,
    events: [
      {
        type,
        actor: actor.id,
        owner: combatant(actor, position),
        at: state.core.time,
        item: gun.templateId,
        part,
        ...(spilled && { spilled }),
      },
    ],
  });
  const item = "item" in command ? items.find((entry) => entry.id === command.item) : undefined;
  switch (command.type) {
    case "copyBadges": {
      if (!item || !isBadgeCopier(content, item)) {
        return { ok: false, reason: "command.noItem" };
      }
      const source =
        command.badge === undefined
          ? items
          : itemsWithinReach(state, actor).filter(({ id }) => id === command.badge);
      const { copies, unreadable, duplicates } = planBadgeCopies(state, content, item, source);
      if (!copies.length) {
        return {
          ok: false,
          reason: unreadable
            ? "command.badgesUnreadable"
            : duplicates
              ? "command.badgesRecorded"
              : "command.noBadges",
        };
      }
      item.badgeCopies = [...(item.badgeCopies ?? []), ...copies];
      return {
        ok: true,
        events: [
          {
            type: "badgesCopied",
            actor: actor.id,
            item: item.id,
            at: state.core.time,
            added: copies.length,
            unreadable,
          },
        ],
      };
    }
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
      const count = command.count ?? incoming.count;
      if (
        !Number.isSafeInteger(count) ||
        count < 1 ||
        count > incoming.count ||
        (count < incoming.count && !template.stackable)
      ) {
        return { ok: false, reason: "command.invalidCount" };
      }
      const partial = count < incoming.count;
      const picked = partial ? { ...incoming, count, id: state.core.nextId } : incoming;
      const stack =
        template.stackable && items.find((entry) => entry.templateId === incoming.templateId);
      if (stack && !Number.isSafeInteger(stack.count + count)) {
        return { ok: false, reason: "command.invalidCount" };
      }
      const weight = itemWeight(content, picked);
      if (inventoryWeight(content, actor) + weight > carryingCapacity(content, actor)) {
        return { ok: false, reason: "command.tooHeavy" };
      }
      if (partial) {
        if (!Number.isSafeInteger(state.core.nextId + 1)) {
          return { ok: false, reason: "command.idExhausted" };
        }
        state.core.nextId += 1;
        incoming.count -= count;
      } else {
        delete state.location.entities[command.item];
      }
      stashItem(content, (actor.inventory ??= { items }).items, picked);
      fillBelt(content, actor, picked);
      return finish("itemPickedUp", picked);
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
      if (
        (template.kind === "ranged" || template.kind === "melee") &&
        !canGrip(content, actor, template.weapon)
      ) {
        return { ok: false, reason: "command.cannotGrip" };
      }
      if (isDead(template, item)) {
        return { ok: false, reason: "command.deadOrdnance" };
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
    case "unload": {
      const gun = command.item === undefined ? slotItem(actor, "hand") : item;
      if (!gun) {
        return {
          ok: false,
          reason: command.item === undefined ? "command.noRangedWeapon" : "command.noItem",
        };
      }
      const template = content.items?.[gun.templateId];
      if (template?.kind !== "ranged") {
        return {
          ok: false,
          reason: command.item === undefined ? "command.noRangedWeapon" : "command.notRangedItem",
        };
      }
      const count = gun.loaded ?? 0;
      if (count === 0) {
        return { ok: false, reason: "command.emptyMagazine" };
      }
      const ammo = template.weapon.ammo;
      const reserve = items.find((entry) => entry.templateId === ammo);
      if (reserve) {
        if (!Number.isSafeInteger(reserve.count + count)) {
          return { ok: false, reason: "command.invalidCount" };
        }
        reserve.count += count;
      } else {
        if (!Number.isSafeInteger(state.core.nextId + 1)) {
          return { ok: false, reason: "command.idExhausted" };
        }
        items.push({ id: state.core.nextId++, templateId: ammo, count });
      }
      gun.loaded = 0;
      return {
        ok: true,
        events: [
          {
            type: "weaponUnloaded",
            actor: actor.id,
            at: state.core.time,
            owner: combatant(actor, position),
            item: gun.templateId,
            count,
            loaded: 0,
          },
        ],
      };
    }
    case "fit": {
      const gun = items.find((entry) => entry.id === command.weapon);
      if (!item || !gun || gun === item) {
        return { ok: false, reason: "command.noItem" };
      }
      const refusal = fittingRefusal(content, gun, item.templateId);
      if (refusal) {
        return { ok: false, reason: refusal };
      }
      gun.fittings = [...(gun.fittings ?? []), item.templateId];
      item.count -= 1;
      if (item.count === 0) {
        items.splice(items.indexOf(item), 1);
        for (const slot of EQUIP_SLOTS) {
          if (equipment?.[slot] === item.id) {
            delete equipment[slot];
          }
        }
      }
      return fitted("weaponFitted", gun, item.templateId);
    }
    case "unfit": {
      const gun = items.find((entry) => entry.id === command.weapon);
      const template = gun && content.items?.[gun.templateId];
      if (!gun || template?.kind !== "ranged" || !gun.fittings?.includes(command.part)) {
        return { ok: false, reason: "command.noItem" };
      }
      if (!Number.isSafeInteger(state.core.nextId + 2)) {
        return { ok: false, reason: "command.idExhausted" };
      }
      const rest = gun.fittings.filter((part) => part !== command.part);
      if (rest.length) {
        gun.fittings = rest;
      } else {
        delete gun.fittings;
      }
      // Rounds the short magazine cannot hold go back into the bag.
      const room = fittedWeapon(content, template.weapon, gun).capacity;
      const spilled = Math.max(0, (gun.loaded ?? 0) - room);
      if (spilled) {
        gun.loaded = room;
        stashItem(content, items, {
          id: state.core.nextId++,
          templateId: template.weapon.ammo,
          count: spilled,
        });
      }
      stashItem(content, items, { id: state.core.nextId++, templateId: command.part, count: 1 });
      return fitted("weaponUnfitted", gun, command.part, spilled);
    }
  }
}
