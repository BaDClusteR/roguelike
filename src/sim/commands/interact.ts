import { openDocument } from "./readable";
import { chebyshevDistance } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex } from "../core/grid";
import type { GameEvent } from "../events/event";
import { isRoomLightCircuit, powered, powerFailure } from "../world/facility";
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
    ({ object, terminal, position, item, readable }) =>
      (object || terminal || readable || item?.readable) &&
      position?.x === point.x &&
      position.y === point.y,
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
  const supply = entity?.powered ?? door?.powered;
  if (!powered(location, supply, core.world)) {
    return {
      ok: false,
      reason:
        entity?.controls && isRoomLightCircuit(entity.controls.circuit)
          ? "command.lightNoPower"
          : powerFailure(supply),
    };
  }
  if (actor.id === core.playerId && entity?.container) {
    return {
      ok: true,
      cost: 0,
      apply() {
        core.interaction = { kind: "transfer", npcId: entity.id };
        return [];
      },
    };
  }
  const readable = entity?.readable ?? entity?.item?.readable;
  if (actor.id === core.playerId && readable) {
    return { ok: true, cost: 0, apply: () => openDocument(readable, context) };
  }
  if (entity?.controls) {
    const { circuit } = entity.controls;
    return {
      ok: true,
      apply: () =>
        runEffects(
          [{ type: "setPower", circuit, on: !powered(location, { circuit }, core.world) }],
          context,
        ),
    };
  }
  if (entity?.schematic && location.facility && actor.id === core.playerId) {
    const zone = entity.schematic;
    return {
      ok: true,
      apply: () => {
        const map = location.facility!;
        if (map.revealed[zone]) {
          return [];
        }
        map.revealed[zone] = true;
        return [{ type: "schematicRead", actor: actor.id, at: core.time, zone }];
      },
    };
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
