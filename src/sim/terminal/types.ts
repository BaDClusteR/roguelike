import type { CalendarStart } from "../core/calendar";
import type { EntityId } from "../core/ids";
import type { DialogLine } from "../dialog/types";
import type { Condition, Script } from "../script/types";
import type { TerminalProtection } from "../security/types";

export type TerminalId = `terminal.${string}`;

export interface TerminalInteraction {
  readonly kind: "terminal";
  readonly entityId: EntityId;
  readonly terminalId: TerminalId;
}

export interface TerminalMail extends DialogLine {
  readonly id: string;
  readonly senderKey: string;
  readonly subjectKey: string;
  readonly date: CalendarStart;
  readonly if?: Condition;
  readonly onRead?: Script;
  readonly tone?: "psi";
}

export interface TerminalAction extends Script {
  readonly id: string;
  readonly nameKey: string;
  readonly resultKey: string;
  readonly deniedKey?: string;
  readonly once?: true;
  readonly confirm?: true;
}

export interface TerminalTemplate {
  readonly nameKey: string;
  readonly protection?: TerminalProtection;
  readonly access?: Condition;
  readonly deniedKey?: string;
  readonly mail: readonly TerminalMail[];
  readonly actions: readonly TerminalAction[];
}
