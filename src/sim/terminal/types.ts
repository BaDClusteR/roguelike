import type { Face } from "../templates";
import type { EntityId } from "../core/ids";
import type { Condition, Script } from "../script/types";
import type { TerminalProtection } from "../security/types";
import type { IncidentDispatch } from "../world/incident";

export type TerminalId = `terminal.${string}`;

export interface TerminalInteraction {
  readonly kind: "terminal";
  readonly entityId: EntityId;
  readonly terminalId: TerminalId;
}

export interface TerminalMail extends IncidentDispatch {
  readonly personal?: true;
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
  readonly doorSwitch?: {
    readonly tag: string;
    readonly openedKey: string;
    readonly closedKey: string;
  };
}

export interface TerminalTemplate {
  readonly nameKey: string;
  readonly surveillance?: true;
  readonly chronological?: true;
  readonly protection?: TerminalProtection;
  /** A terminal of one person: the login screen shows their card. */
  readonly owner?: {
    readonly surnameKey: string;
    readonly nameKey: string;
    readonly jobKey: string;
    readonly face: Face;
  };
  readonly access?: Condition;
  readonly deniedKey?: string;
  readonly durability?: number;
  readonly mail: readonly TerminalMail[];
  readonly actions: readonly TerminalAction[];
}
