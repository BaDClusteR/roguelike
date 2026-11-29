import type { Point } from "../core/geometry";
import { isInBounds } from "../core/grid";
import type { GameEvent } from "../events/event";
import { carryingCapacity } from "../rules/combat";
import { addStack, initializeInventory, inventoryWeight, itemsNeeded } from "../rules/items";
import { tileAt } from "../rules/terrain";
import { initializeActor } from "../state/actor";
import type { SpatialIndex } from "../state/spatial-index";
import type { Actor, Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import { combatant, removeActor } from "./actor-death";
import type { DevCommand, RejectedCommand, RejectReason } from "./command";

type DevResult = { readonly ok: true; readonly events: GameEvent[] } | RejectedCommand;

function cellFailure(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  point: Point,
  ignore?: number,
): RejectReason | undefined {
  if (!isInBounds(state.location, point)) {
    return "command.outsideMap";
  }
  if (!tileAt(content, state.location, point)?.passable) {
    return "command.blockedTile";
  }
  const occupant = spatial.actorAt(point);
  if (occupant !== undefined && occupant !== ignore) {
    return "command.occupied";
  }
}

export function executeDev(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  player: Actor,
  command: DevCommand,
): DevResult {
  const at = state.core.time;
  switch (command.type) {
    case "dev.give": {
      const template = content.items?.[command.templateId];
      if (!template) {
        return { ok: false, reason: "command.unknownItem" };
      }
      if (!Number.isSafeInteger(command.count) || command.count < 1) {
        return { ok: false, reason: "command.invalidCount" };
      }
      if (
        inventoryWeight(content, player) + template.weight * command.count >
        carryingCapacity(content, player)
      ) {
        return { ok: false, reason: "command.tooHeavy" };
      }
      if (!Number.isSafeInteger(state.core.nextId + itemsNeeded(content, command))) {
        return { ok: false, reason: "command.idExhausted" };
      }
      addStack(
        content,
        (player.inventory ??= { items: [] }).items,
        command,
        () => state.core.nextId++,
      );
      return { ok: true, events: [] };
    }
    case "dev.teleport": {
      const from = player.position;
      if (!from) {
        return { ok: false, reason: "command.noPosition" };
      }
      const reason = cellFailure(state, content, spatial, command.to, player.id);
      if (reason) {
        return { ok: false, reason };
      }
      const to = { ...command.to };
      player.position = to;
      spatial.move(player.id, from, to);
      return {
        ok: true,
        events: [{ type: "actorMoved", actor: player.id, at, from: { ...from }, to: { ...to } }],
      };
    }
    case "dev.spawn": {
      const template = creatureTemplate(content, command.templateId);
      if (!template) {
        return { ok: false, reason: "command.unknownTemplate" };
      }
      const reason = cellFailure(state, content, spatial, command.at);
      if (reason) {
        return { ok: false, reason };
      }
      const id = state.core.nextId;
      const startingItems = template.startingItems ?? [];
      const needed =
        1 + startingItems.reduce((count, spec) => count + itemsNeeded(content, spec), 0);
      if (!Number.isSafeInteger(id + needed)) {
        return { ok: false, reason: "command.idExhausted" };
      }
      const position = { ...command.at };
      const entity: Entity = {
        id,
        templateId: command.templateId,
        position,
        actor: { nextActAt: at },
      };
      initializeActor(content, entity);
      state.core.nextId += 1;
      initializeInventory(content, entity, () => state.core.nextId++);
      state.location.entities[id] = entity;
      spatial.add(id, position);
      return {
        ok: true,
        events: [{ type: "actorSpawned", actor: id, at, position: { ...position } }],
      };
    }
    case "dev.setHealth": {
      const target = state.location.entities[command.target];
      if (!target?.actor || !target.health || !target.position) {
        return { ok: false, reason: "command.noTarget" };
      }
      const maximum = creatureTemplate(content, target.templateId)?.maxHp ?? target.health.hp;
      if (!Number.isSafeInteger(command.hp) || command.hp < 0 || command.hp > maximum) {
        return { ok: false, reason: "command.invalidHealth" };
      }
      if (command.hp === 0) {
        return {
          ok: true,
          events: removeActor(state, content, spatial, combatant(target, target.position)),
        };
      }
      target.health.hp = command.hp;
      return { ok: true, events: [] };
    }
    case "dev.advanceTime": {
      const nextActAt = at + command.ticks;
      if (
        !Number.isSafeInteger(command.ticks) ||
        command.ticks < 1 ||
        !Number.isSafeInteger(nextActAt)
      ) {
        return { ok: false, reason: "command.invalidTime" };
      }
      player.actor.nextActAt = nextActAt;
      return { ok: true, events: [] };
    }
    case "dev.setInvulnerable": {
      player.invulnerable = command.enabled;
      return { ok: true, events: [] };
    }
    case "dev.reveal": {
      state.location.explored.fill(1);
      return { ok: true, events: [] };
    }
  }
}
