import type { Direction, Point } from "../core/geometry";
import { step } from "../core/geometry";
import type { EntityId } from "../core/ids";
import { talkTarget } from "../dialog/dialog";
import { areHostile } from "../rules/relations";
import { sameParty } from "../rules/party";
import { doorAt } from "../rules/terrain";
import { terminalAt } from "../terminal/terminal";
import type { DeepReadonly } from "../state/readonly";
import type { GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { Command } from "./command";

export function resolveBump(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  actorAt: (point: Point) => EntityId | undefined,
  actor: EntityId,
  direction: Direction,
): Command {
  const source = state.location.entities[actor];
  if (source?.position) {
    const point = step(source.position, direction);
    const door = doorAt(state.location, point);
    if (door && !door.open) {
      return {
        type: door.locked && (door.interaction || door.codeLock) ? "interact" : "openDoor",
        actor,
        target: point,
      };
    }
    const targetId = actorAt(point);
    const target = targetId === undefined ? undefined : state.location.entities[targetId];
    if (target && sameParty(source, target)) {
      return { type: "swap", actor, target: target.id };
    }
    if (target && areHostile(content, source, target, state.core, state.location.entities)) {
      return { type: "attack", actor, target: target.id };
    }
    if (target && talkTarget(state, content, source, target.id)) {
      return { type: "talk", actor, target: target.id };
    }
    const terminal = Object.values(state.location.entities).find(
      (entity) =>
        entity.position?.x === point.x &&
        entity.position.y === point.y &&
        terminalAt(content, entity),
    );
    if (terminal) {
      return { type: "interact", actor, target: terminal.id };
    }
  }
  return { type: "move", actor, direction };
}
