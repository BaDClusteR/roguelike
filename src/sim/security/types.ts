import type { EntityId } from "../core/ids";
import type { Condition, Effect } from "../script/types";
import type { TerminalId } from "../terminal/types";

export interface DoorCode {
  readonly length: number;
  readonly fixed?: string;
}

export interface Lockout {
  readonly failures: number;
  readonly ticks: number;
  /** How long a lock beeps and glows red once the errors run out. Only the common rule has it. */
  readonly alarm?: number;
}

export interface CodeLock {
  readonly codeKey: string;
  readonly length: number;
  /** Its own limit of errors instead of the common one from the content. */
  readonly lockout?: Lockout;
  readonly onError?: readonly Effect[];
  /** The words on the lock itself when it does not close an ordinary room. */
  readonly titleKey?: string;
  readonly look?: KeypadLook;
}

export const keypadLooks = ["steel", "lab", "patched"] as const;
export type KeypadLook = (typeof keypadLooks)[number];

export interface KeypadInteraction {
  readonly kind: "keypad";
  readonly cell: number;
  readonly entered: string;
  readonly status?: "error" | "open";
}

export interface HackDifficulty {
  readonly alphabet: string;
  readonly length: number;
  readonly baseAttempts: number;
  readonly intelligenceStep: number;
  readonly attemptTicks: number;
  readonly lockoutTicks: number;
}

export interface TerminalProtection {
  readonly level: number;
  readonly entrance?: true;
  readonly password?: true;
  readonly mail?: readonly string[];
  readonly actions?: readonly string[];
  readonly onFailure?: readonly Effect[];
}

export interface HackProgram {
  readonly id: string;
  readonly nameKey: string;
  readonly if: Condition;
  readonly uses: number;
  readonly effect:
    | { readonly type: "reveal" }
    | { readonly type: "attempts"; readonly amount: number }
    | { readonly type: "exclude"; readonly count: number };
}

export interface HackAttempt {
  readonly guess: string;
  readonly exact: number;
  readonly misplaced: number;
}

export interface HackInteraction {
  readonly kind: "hack";
  readonly terminalId: TerminalId;
  readonly entityId: EntityId;
  readonly secret: string;
  readonly entered: string;
  readonly attemptsLeft: number;
  readonly attempts: readonly HackAttempt[];
  readonly revealed?: Readonly<Partial<Record<number, string>>>;
  readonly excluded?: string;
  readonly used?: Readonly<Partial<Record<string, number>>>;
  readonly outcome?: "success" | "failed";
  readonly remote?: true;
}
