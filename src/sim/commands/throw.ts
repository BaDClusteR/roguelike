import { chebyshevDistance } from "../core/geometry";
import { isInBounds } from "../core/grid";
import { ACTION_COST } from "../core/time";
import type { GameEvent } from "../events/event";
import { throwPath, throwRange } from "../rules/devices";
import { placeItem } from "../rules/items";
import { EQUIP_SLOTS } from "../state/items";
import type { Actor, GameView, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { combatant } from "./actor-death";
import type { RejectedCommand, ThrowCommand } from "./command";
import type { ActionObserver } from "./blast";

export function prepareThrow(
  state: GameView,
  content: ContentRegistry,
  actor: Actor,
  command: ThrowCommand,
  present?: ActionObserver,
): { ok: true; cost: number; apply: () => GameEvent[] } | RejectedCommand {
  const { core, location } = state;
  const { inventory, position } = actor;
  const item = inventory?.items.find(({ id }) => id === command.item);
  if (!item || !inventory) {
    return { ok: false, reason: "command.noItem" };
  }
  const template = content.items?.[item.templateId];
  if (!template) {
    return { ok: false, reason: "command.notThrowable" };
  }
  if (!position || !isInBounds(location, command.target)) {
    return { ok: false, reason: "command.invalidThrowTarget" };
  }
  if (chebyshevDistance(position, command.target) > throwRange(content, actor, item)) {
    return { ok: false, reason: "command.outOfRange" };
  }
  if (item.count > 1 && !Number.isSafeInteger(core.nextId + 1)) {
    return { ok: false, reason: "command.invalidCount" };
  }
  const trajectory = throwPath(content, location, position, command.target, item);
  const positionAtImpact = trajectory.at(-1)!;
  const at = core.time;
  const effect = template.throwable?.effect;
  if (
    effect?.kind === "blast" &&
    (!template.explosion || !Number.isSafeInteger(at + effect.duration))
  ) {
    return { ok: false, reason: "command.invalidTime" };
  }
  return {
    ok: true,
    cost: ACTION_COST.throw,
    apply() {
      item.count -= 1;
      const id = item.count === 0 ? item.id : core.nextId++;
      if (item.count === 0) {
        inventory.items.splice(inventory.items.indexOf(item), 1);
        for (const slot of EQUIP_SLOTS) {
          if (actor.equipment?.[slot] === id) {
            delete actor.equipment[slot];
          }
        }
      }
      present?.(location);
      if (effect?.kind === "blast" && template.explosion) {
        (location.scheduled ??= {})[id] = {
          type: "explode",
          at: at + effect.duration,
          source: actor.id,
          position: { ...positionAtImpact },
          blast: { ...template.explosion },
          item: item.templateId,
        };
      } else if (effect && effect.kind !== "noise") {
        (location.devices ??= {})[id] = {
          templateId: item.templateId,
          position: { ...positionAtImpact },
          startedAt: at,
        };
      } else {
        placeItem(content, location, positionAtImpact, { ...item, id, count: 1 });
      }
      present?.(location);
      return [
        {
          type: "itemThrown",
          actor: actor.id,
          at,
          owner: combatant(actor, position),
          item: item.templateId,
          count: 1,
          trajectory,
          ...(effect && effect.kind !== "blast" && effect.kind !== "noise" ? { device: id } : {}),
          ...(effect?.kind === "blast" ? { fuseAt: at + effect.duration } : {}),
        },
        ...(effect?.kind === "noise"
          ? [
              {
                type: "noiseEmitted" as const,
                actor: actor.id,
                at,
                position: positionAtImpact,
                kind: "decoy" as const,
                loudness: effect.loudness,
              },
            ]
          : []),
      ];
    },
  };
}

export function expireDevices(
  content: ContentRegistry,
  location: LocationState,
  at: number,
): boolean {
  const devices = location.devices;
  if (!devices) {
    return false;
  }
  let changed = false;
  for (const [key, device] of Object.entries(devices)) {
    const effect = content.items?.[device.templateId]?.throwable?.effect;
    if (effect && effect.kind !== "noise" && at - device.startedAt < effect.duration) {
      continue;
    }
    const id = Number(key);
    delete devices[id];
    changed = true;
    if (effect?.kind === "flare") {
      placeItem(content, location, device.position, { id, templateId: effect.spent, count: 1 });
    }
  }
  if (changed && Object.keys(devices).length === 0) {
    delete location.devices;
  }
  return changed;
}
