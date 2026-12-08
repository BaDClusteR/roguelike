import { evaluateCondition } from "../script/conditions";
import type { ConditionContext } from "../script/conditions";
import type { DeepReadonly } from "../state/readonly";
import type { Entity } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { TerminalAction, TerminalId, TerminalTemplate } from "./types";
import { hackGranted } from "../security/rules";

export function terminalAt(content: ContentRegistry, entity: DeepReadonly<Entity> | undefined) {
  const terminal = entity?.terminal && content.terminals?.[entity.terminal];
  return terminal && entity.recordedMail?.length
    ? { ...terminal, mail: [...terminal.mail, ...entity.recordedMail] }
    : terminal;
}

export function terminalFlag(id: TerminalId, kind: "mail" | "action", entry: string): string {
  return `${id}.${kind}.${entry}`;
}

export function terminalAccess(
  id: TerminalId,
  terminal: TerminalTemplate,
  context: ConditionContext,
): boolean {
  if (terminal.protection?.entrance) {
    return (
      hackGranted(id, context) || (!!terminal.access && evaluateCondition(terminal.access, context))
    );
  }
  return evaluateCondition(terminal.access, context);
}

export function visibleMail(id: TerminalId, terminal: TerminalTemplate, context: ConditionContext) {
  const granted = hackGranted(id, context);
  return terminal.mail.filter(
    (mail) =>
      (granted || !terminal.protection?.mail?.includes(mail.id)) &&
      evaluateCondition(mail.if, context),
  );
}

export function terminalActionState(
  id: TerminalId,
  action: TerminalAction,
  context: ConditionContext,
): "ready" | "done" | "unavailable" {
  if (action.once && context.state.core.flags?.[terminalFlag(id, "action", action.id)] === true) {
    return "done";
  }
  const protectedAction = context.content.terminals?.[id]?.protection?.actions?.includes(action.id);
  return (!protectedAction || hackGranted(id, context)) && evaluateCondition(action.if, context)
    ? "ready"
    : "unavailable";
}

export function terminalDoor(action: TerminalAction, context: ConditionContext) {
  const tag = action.doorSwitch?.tag;
  if (tag) {
    return Object.entries(context.state.location.doors ?? {}).find(([, door]) => door.tag === tag);
  }
}
