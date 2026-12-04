import type { EntityId } from "../core/ids";
import type { Condition, Effect } from "../script/types";
import type { TerminalId } from "../terminal/types";

export interface DoorCode {
  readonly length: number;
  readonly fixed?: string;
}

export interface CodeLock {
  readonly codeKey: string;
  readonly length: number;
  readonly lockout?: { readonly failures: number; readonly ticks: number };
  readonly onError?: readonly Effect[];
}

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
