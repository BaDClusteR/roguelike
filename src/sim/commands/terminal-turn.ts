import type { EntityId } from "../core/ids";
import { Rng } from "../core/rng";
import type { GameEvent } from "../events/event";
import { checkCondition, runEffects } from "../script/effects";
import type { ScriptContext } from "../script/effects";
import type { Actor } from "../state/state";
import {
  terminalAccess,
  terminalActionState,
  terminalAt,
  terminalFlag,
  visibleMail,
} from "../terminal/terminal";
import type { DevTerminalCommand, RejectedCommand, TerminalCommand } from "./command";

export function openTerminal(
  actor: Actor,
  entityId: EntityId,
  context: ScriptContext,
): GameEvent[] {
  const { core, location } = context.state;
  const terminalId = location.entities[entityId]!.terminal!;
  core.interaction = { kind: "terminal", entityId, terminalId };
  context.trace?.("script", () => ({
    key: "dev.trace.terminal",
    params: { terminal: terminalId, entry: "open" },
  }));
  return [{ type: "terminalOpened", actor: actor.id, at: core.time, terminal: terminalId }];
}

export function executeTerminal(
  actor: Actor,
  command: TerminalCommand | DevTerminalCommand | { type: "endInteraction" },
  dependencies: Omit<ScriptContext, "subject" | "rng">,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  const { state, content, trace } = dependencies;
  const { core, location } = state;
  const { interaction, time: at } = core;
  const context = { ...dependencies, subject: actor, rng: new Rng(core.rng) };
  if (command.type === "dev.terminal") {
    if (interaction) {
      return { ok: false, reason: "command.interactionActive" };
    }
    const device = Object.values(location.entities).find(
      (entity) => entity.terminal === command.terminal,
    );
    return device && terminalAt(content, device)
      ? { ok: true, events: openTerminal(actor, device.id, context) }
      : { ok: false, reason: "command.noTerminal" };
  }
  if (interaction?.kind !== "terminal") {
    return { ok: false, reason: "command.noTerminal" };
  }
  const base = { actor: actor.id, at, terminal: interaction.terminalId };
  if (command.type === "endInteraction") {
    delete core.interaction;
    return { ok: true, events: [{ type: "terminalClosed", ...base }] };
  }
  const terminal = terminalAt(content, location.entities[interaction.entityId]);
  if (!terminal) {
    return { ok: false, reason: "command.noTerminal" };
  }
  if (!terminalAccess(interaction.terminalId, terminal, context)) {
    return { ok: false, reason: "command.terminalDenied", messageKey: terminal.deniedKey };
  }
  if (command.type === "terminalReadMail") {
    const mail = visibleMail(interaction.terminalId, terminal, context).find(
      ({ id }) => id === command.mail,
    );
    if (!mail) {
      return { ok: false, reason: "command.terminalUnavailable" };
    }
    const key = terminalFlag(interaction.terminalId, "mail", mail.id);
    if (core.flags?.[key] === true) {
      return { ok: true, events: [] };
    }
    (core.flags ??= {})[key] = true;
    trace?.("script", () => ({
      key: "dev.trace.terminal",
      params: { terminal: interaction.terminalId, entry: mail.id },
    }));
    return {
      ok: true,
      events: [
        { type: "terminalMailRead", ...base, mail: mail.id },
        ...(mail.onRead && checkCondition(mail.onRead.if, context)
          ? runEffects(mail.onRead.do, context)
          : []),
      ],
    };
  }
  const action = terminal.actions.find(({ id }) => id === command.action);
  if (!action) {
    return { ok: false, reason: "command.terminalUnavailable" };
  }
  const status = terminalActionState(interaction.terminalId, action, context);
  if (status === "done") {
    return { ok: false, reason: "command.terminalDone" };
  }
  if (status !== "ready") {
    return { ok: false, reason: "command.terminalUnavailable", messageKey: action.deniedKey };
  }
  if (action.confirm && command.confirmed !== true) {
    return { ok: false, reason: "command.terminalConfirmation" };
  }
  if (
    action.do.some(
      (effect) =>
        effect.type === "setDoor" &&
        !Object.values(location.doors ?? {}).some(({ tag }) => tag === effect.tag),
    )
  ) {
    return {
      ok: false,
      reason: "command.terminalUnavailable",
      messageKey: "ui.terminal.missingDoor",
    };
  }
  trace?.("script", () => ({
    key: "dev.trace.terminal",
    params: { terminal: interaction.terminalId, entry: action.id },
  }));
  const events = runEffects(action.do, context);
  const failed = events.some(({ type }) => type === "scriptError");
  if (action.once && (!failed || events.some(({ type }) => type !== "scriptError"))) {
    (core.flags ??= {})[terminalFlag(interaction.terminalId, "action", action.id)] = true;
  }
  return {
    ok: true,
    events: [
      ...events,
      {
        type: "terminalActionCompleted",
        ...base,
        action: action.id,
        resultKey: failed ? "ui.terminal.failed" : action.resultKey,
      },
    ],
  };
}
