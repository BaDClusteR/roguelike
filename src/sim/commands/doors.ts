import { chebyshevDistance } from "../core/geometry";
import { cellIndex, isInBounds } from "../core/grid";
import type { GameEvent } from "../events/event";
import { hasPerk } from "../rules/combat";
import type { SpatialIndex } from "../state/spatial-index";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { DoorCommand, RejectedCommand } from "./command";

export function changeDoor(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  actor: Actor,
  command: DoorCommand,
): { ok: true; events: GameEvent[] } | RejectedCommand {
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
  const open = type !== "closeDoor";
  if (forced && !door.locked) {
    return { ok: false, reason: "command.doorNotLocked" };
  }
  if (forced && !hasPerk(content, actor, "forceDoor")) {
    return { ok: false, reason: "command.noDoorPerk" };
  }
  if (open && door.locked && !forced) {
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
  door.open = open;
  if (forced) {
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
