import { chebyshevDistance } from "../core/geometry";
import { isInBounds } from "../core/grid";
import { ACTION_COST, TICKS_PER_SECOND } from "../core/time";
import type { GameEvent } from "../events/event";
import { throwPath, throwRange } from "../rules/devices";
import { placeItem } from "../rules/items";
import { EQUIP_SLOTS } from "../state/items";
import type { ItemInstance } from "../state/items";
import {
  beltable,
  dudChance,
  earlyChance,
  handBurstChance,
  isDead,
  mineAt,
  ordnanceOf,
} from "../rules/ordnance";
import { ageOf } from "../rules/rust";
import { burstInHand, facingTo } from "./mines";
import type { MineSurroundings } from "./mines";
import { detonate } from "./blast";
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
):
  | { ok: true; cost: number; apply: (surroundings?: MineSurroundings) => GameEvent[] }
  | RejectedCommand {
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
  const ordnance = ordnanceOf(template);
  const laid = command.mode === "lay";
  if (
    (laid && ordnance !== "mine") ||
    (command.mode === "impact" && ordnance !== "grenade") ||
    (command.mode && isDead(template, item))
  ) {
    return {
      ok: false,
      reason: command.mode && ordnance ? "command.deadOrdnance" : "command.notThrowable",
    };
  }
  const target = laid && position ? position : command.target;
  if (!position || !isInBounds(location, target)) {
    return { ok: false, reason: "command.invalidThrowTarget" };
  }
  if (laid && mineAt(location, position)) {
    return { ok: false, reason: "command.occupied" };
  }
  if (chebyshevDistance(position, target) > throwRange(content, actor, item)) {
    return { ok: false, reason: "command.outOfRange" };
  }
  if (item.count > 1 && !Number.isSafeInteger(core.nextId + 1)) {
    return { ok: false, reason: "command.invalidCount" };
  }
  const trajectory = laid
    ? [{ ...position }]
    : throwPath(content, location, position, target, item);
  const positionAtImpact = trajectory.at(-1)!;
  const at = core.time;
  const effect = template.throwable?.effect;
  if (
    effect?.kind === "blast" &&
    (!template.explosion || !Number.isSafeInteger(at + effect.duration))
  ) {
    return { ok: false, reason: "command.invalidTime" };
  }
  const age = ageOf(item);
  return {
    ok: true,
    cost: laid ? ACTION_COST.throw * 2 : ACTION_COST.throw,
    apply(surroundings) {
      const rng = surroundings?.rng;
      item.count -= 1;
      const id = item.count === 0 ? item.id : core.nextId++;
      if (item.count === 0) {
        inventory.items.splice(inventory.items.indexOf(item), 1);
        for (const slot of EQUIP_SLOTS) {
          if (actor.equipment?.[slot] === id) {
            delete actor.equipment[slot];
          }
        }
        fillBelt(content, actor, item);
      }
      const owner = combatant(actor, position);
      const thrown = { ...item, id, count: 1 };
      if (ordnance && rng && surroundings && rng.chance(handBurstChance(age))) {
        return burstInHand(surroundings, actor, item.templateId, facingTo(position, target));
      }
      present?.(location);
      const events: GameEvent[] = laid
        ? []
        : [
            {
              type: "itemThrown",
              actor: actor.id,
              at,
              owner,
              item: item.templateId,
              count: 1,
              trajectory,
              ...(effect &&
              effect.kind !== "blast" &&
              effect.kind !== "noise" &&
              effect.kind !== "mine"
                ? { device: id }
                : {}),
            },
          ];
      if (effect?.kind === "mine") {
        const ready = !mineAt(location, positionAtImpact) && !rng?.chance(dudChance(age));
        if (ready) {
          (location.mines ??= {})[id] = {
            templateId: item.templateId,
            position: { ...positionAtImpact },
            owner: actor.id,
            laidAt: at,
            ...(age && { age }),
          };
          events.push({
            type: "mineLaid",
            actor: actor.id,
            at,
            item: item.templateId,
            owner,
            position: { ...positionAtImpact },
          });
        } else {
          placeItem(content, location, positionAtImpact, thrown);
          events.push({
            type: "ordnanceFailed",
            actor: actor.id,
            at,
            item: item.templateId,
            failure: "noArm",
            position: { ...positionAtImpact },
          });
        }
      } else if (effect?.kind === "blast" && template.explosion) {
        const dud = !!rng?.chance(dudChance(age));
        let fuse = command.mode === "impact" ? 0 : effect.duration;
        // A rusty fuse may burn through sooner: every second of it has its own chance.
        for (let second = 0; second * TICKS_PER_SECOND < fuse; second += 1) {
          if (rng?.chance(earlyChance(age))) {
            fuse = second * TICKS_PER_SECOND;
            break;
          }
        }
        const scheduled = {
          type: "explode" as const,
          at: at + fuse,
          source: actor.id,
          position: { ...positionAtImpact },
          blast: { ...template.explosion },
          item: item.templateId,
          ...(dud && { dud: true as const }),
          ...(age && { age }),
        };
        if (fuse === 0 && !dud && surroundings) {
          events.push(
            ...detonate(
              state,
              content,
              surroundings.spatial,
              actor,
              scheduled.position,
              scheduled.blast,
              surroundings.rng,
              surroundings.present,
              surroundings.impact,
              { cause: { kind: "blast", explosive: item.templateId } },
            ),
          );
        } else {
          (location.scheduled ??= {})[id] = scheduled;
          const event = events[0];
          if (event?.type === "itemThrown") {
            events[0] = { ...event, fuseAt: at + fuse };
          }
        }
      } else if (effect && effect.kind !== "noise") {
        (location.devices ??= {})[id] = {
          templateId: item.templateId,
          position: { ...positionAtImpact },
          startedAt: at,
        };
      } else {
        placeItem(content, location, positionAtImpact, thrown);
      }
      present?.(location);
      if (effect?.kind === "noise") {
        events.push({
          type: "noiseEmitted" as const,
          actor: actor.id,
          at,
          position: positionAtImpact,
          kind: "decoy" as const,
          loudness: effect.loudness,
        });
      }
      return events;
    },
  };
}

/** The belt is never left empty while the bag still holds the same kind of charge in order. */
export function fillBelt(
  content: ContentRegistry,
  actor: Actor,
  spent: Pick<ItemInstance, "templateId">,
): void {
  if (actor.equipment?.belt !== undefined) {
    return;
  }
  const template = content.items?.[spent.templateId];
  const next = actor.inventory?.items
    .filter(
      (candidate) => candidate.templateId === spent.templateId && !isDead(template, candidate),
    )
    .sort((a, b) => ageOf(a) - ageOf(b))[0];
  if (next && beltable(template)) {
    (actor.equipment ??= {}).belt = next.id;
  }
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
    if (
      effect &&
      effect.kind !== "noise" &&
      effect.kind !== "mine" &&
      at - device.startedAt < effect.duration
    ) {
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
