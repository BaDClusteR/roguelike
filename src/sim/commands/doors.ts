import { scanBadge } from "../rules/badge";
import { chebyshevDistance } from "../core/geometry";
import { cellIndex, isInBounds } from "../core/grid";
import type { GameEvent } from "../events/event";
import { powered, powerFailure } from "../world/facility";
import { hasPerk } from "../rules/combat";
import { spendLock } from "../security/codes";
import type { SpatialIndex } from "../state/spatial-index";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { DoorCommand, InspectLockCommand, RejectedCommand } from "./command";

type DoorResult = { ok: true; events: GameEvent[] } | RejectedCommand;

/** Reading the display takes no time and changes only what the Courier knows. */
export function inspectLock(
  { core, location }: GameView,
  actor: Actor,
  { target }: InspectLockCommand,
): DoorResult {
  if (!actor.position || chebyshevDistance(actor.position, target) !== 1) {
    return { ok: false, reason: "command.outOfReach" };
  }
  const door = isInBounds(location, target)
    ? location.doors?.[cellIndex(target, location.width)]
    : undefined;
  if (!door?.badgeLock) {
    return { ok: false, reason: "command.noDoor" };
  }
  if (!powered(location, door.powered, core.world)) {
    return { ok: false, reason: powerFailure(door.powered) };
  }
  if (door.badgeLock.inspected) {
    return { ok: true, events: [] };
  }
  door.badgeLock.inspected = true;
  return {
    ok: true,
    events: [{ type: "lockInspected", actor: actor.id, at: core.time, position: { ...target } }],
  };
}

export function changeDoor(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  actor: Actor,
  command: DoorCommand,
): DoorResult {
  const { target, type } = command;
  const { location, core } = state;
  if (!actor.position || chebyshevDistance(actor.position, target) !== 1) {
    return { ok: false, reason: "command.outOfReach" };
  }
  const index = cellIndex(target, location.width);
  const door = isInBounds(location, target) ? location.doors?.[index] : undefined;
  if (!door) {
    return { ok: false, reason: "command.noDoor" };
  }
  const forced = type === "forceDoor";
  if (forced && door.badgeLock) {
    return { ok: false, reason: "command.doorLocked" };
  }
  if (!forced && !powered(location, door.powered, core.world)) {
    return { ok: false, reason: powerFailure(door.powered) };
  }
  const open = type !== "closeDoor";
  if (forced && !door.locked) {
    return { ok: false, reason: "command.doorNotLocked" };
  }
  if (forced && !hasPerk(content, actor, "forceDoor")) {
    return { ok: false, reason: "command.noDoorPerk" };
  }
  const hasCard =
    door.access !== undefined &&
    actor.inventory?.items.some(({ access }) => access === door.access);
  if (open && door.locked && !door.badgeLock && !forced && !hasCard) {
    return { ok: false, reason: "command.doorLocked" };
  }
  if (door.open === open) {
    return { ok: false, reason: open ? "command.doorAlreadyOpen" : "command.doorAlreadyClosed" };
  }
  if (
    !forced &&
    actor.id !== core.playerId &&
    (!actor.brain || !content.brains?.[actor.brain.profileId]?.opensDoors)
  ) {
    return { ok: false, reason: "command.cannotOpenDoor" };
  }
  if (!open && spatial.actorAt(target) !== undefined) {
    return { ok: false, reason: "command.occupied" };
  }
  if (open && door.locked && door.badgeLock) {
    const item = actor.inventory?.items.find((entry) => entry.id === command.badge);
    const scan = item && scanBadge(state, content, item, door.badgeLock.room, command.copy);
    if (!scan) {
      return { ok: false, reason: "command.doorLocked" };
    }
    if (scan.verdict !== "granted") {
      if (scan.verdict === "denied") {
        const denied = door.badgeLock.denied ?? [];
        if (!denied.includes(scan.number)) {
          door.badgeLock.denied = [...denied, scan.number];
        }
      }
      return {
        ok: true,
        events: [{ type: "badgeRejected", actor: actor.id, at: core.time, reason: scan.verdict }],
      };
    }
    delete door.locked;
    delete door.badgeLock;
  }
  door.open = open;
  if (forced) {
    spendLock(core, door.codeLock, "broken");
  }
  if (forced || (open && hasCard)) {
    delete door.locked;
  }
  location.tiles[index] = open ? door.openTile : door.closedTile;
  return {
    ok: true,
    events: [
      {
        type: forced ? "doorForced" : open ? "doorOpened" : "doorClosed",
        actor: actor.id,
        at: core.time,
        position: { ...target },
      },
    ],
  };
}
