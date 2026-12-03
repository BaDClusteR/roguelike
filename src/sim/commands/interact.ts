import { chebyshevDistance } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex } from "../core/grid";
import type { GameEvent } from "../events/event";
import { doorAt } from "../rules/terrain";
import { checkCondition, runEffects } from "../script/effects";
import type { ScriptContext } from "../script/effects";
import type { DeepReadonly } from "../state/readonly";
import type { Actor, LocationState } from "../state/state";
import type { InteractCommand, RejectedCommand } from "./command";
import { openTerminal } from "./terminal-turn";
import { terminalAt } from "../terminal/terminal";

export function objectAt(location: DeepReadonly<LocationState>, point: Point) {
  return Object.values(location.entities).find(
    ({ object, terminal, position }) =>
      (object || terminal) && position?.x === point.x && position.y === point.y,
  );
}

export function prepareInteraction(
  actor: Actor,
  command: InteractCommand,
  context: ScriptContext,
): { ok: true; cost?: number; apply: () => GameEvent[] } | RejectedCommand {
  const {
    state: { location, core },
    content,
  } = context;
  const { target } = command;
  const entity =
    typeof target === "number" ? location.entities[target] : objectAt(location, target);
  const door = typeof target === "number" ? undefined : doorAt(location, target);
  const position = typeof target === "number" ? entity?.position : target;
  const object = entity?.object ?? (door?.locked && door.interaction);
  if (!actor.position || !position) {
    return { ok: false, reason: "command.noInteraction" };
  }
  if (chebyshevDistance(actor.position, position) > 1) {
    return { ok: false, reason: "command.outOfReach" };
  }
  if (entity && terminalAt(content, entity)) {
    return actor.id === core.playerId
      ? { ok: true, apply: () => openTerminal(actor, entity.id, context) }
      : { ok: false, reason: "command.noInteraction" };
  }
  if (door && actor.id !== core.playerId) {
    return { ok: false, reason: "command.doorLocked" };
  }
  if (door?.locked && door.codeLock) {
    return {
      ok: true,
      apply() {
        core.interaction = {
          kind: "keypad",
          cell: cellIndex(position, location.width),
          entered: "",
        };
        return [{ type: "keypadOpened", actor: actor.id, at: core.time }];
      },
    };
  }
  if (!object) {
    return { ok: false, reason: "command.noInteraction" };
  }
  const template = content.objects?.[object];
  if (!template) {
    return { ok: false, reason: "command.noInteraction" };
  }
  if (!checkCondition(template.if, context)) {
    return {
      ok: false,
      reason: "command.interactionUnavailable",
      ...(template.deniedKey ? { messageKey: template.deniedKey } : {}),
    };
  }
  return {
    ok: true,
    cost: template.cost,
    apply: () => [
      { type: "interacted", actor: actor.id, at: core.time, object, position: { ...position } },
      ...runEffects(template.do, context),
    ],
  };
}
