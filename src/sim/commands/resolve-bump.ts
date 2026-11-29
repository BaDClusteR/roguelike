import type { Direction, Point } from "../core/geometry";
import { step } from "../core/geometry";
import type { EntityId } from "../core/ids";
import { attitude } from "../rules/relations";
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
    const targetId = actorAt(step(source.position, direction));
    const target = targetId === undefined ? undefined : state.location.entities[targetId];
    if (
      target &&
      (attitude(content, source, target) === "hostile" ||
        attitude(content, target, source) === "hostile")
    ) {
      return { type: "attack", actor, target: target.id };
    }
  }
  return { type: "move", actor, direction };
}
