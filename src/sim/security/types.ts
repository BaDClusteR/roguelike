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
  /** How much noise the terminal bears before it closes. */
  readonly alarm: number;
  /** Every so many points of technique add this much to it. */
  readonly techniqueStep: number;
  readonly techniqueAlarm: number;
  readonly noise: Readonly<Record<HackMove, number>>;
  readonly ticks: Readonly<Record<HackMove, number>>;
  readonly lockoutTicks: number;
}

/** Turning a block, taking a new snapshot of the memory and a wrong word. */
export type HackMove = "turn" | "shot" | "guess";

export interface HackWords {
  readonly themes: readonly { readonly hintKey: string; readonly words: readonly string[] }[];
  /** Words of the machine itself: they lie next to the password and are never it. */
  readonly service: readonly string[];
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
  readonly effect: "align" | "wash" | "warm";
}

export interface HackBlock {
  /** The real letters, row after row. */
  readonly text: string;
  readonly words: readonly { readonly word: string; readonly at: number }[];
  readonly real: number;
  readonly dial: number;
  /** Cells known to be rubbish. */
  readonly dead?: readonly number[];
}

export interface HackInteraction {
  readonly kind: "hack";
  readonly terminalId: TerminalId;
  readonly entityId: EntityId;
  readonly secret: string;
  readonly hintKey: string;
  readonly blocks: readonly HackBlock[];
  readonly alarm: number;
  readonly limit: number;
  /** Words that did not fit. */
  readonly tried?: readonly string[];
  /** The block the password was lately read from. */
  readonly warm?: number;
  readonly used?: Readonly<Partial<Record<string, number>>>;
  readonly outcome?: "success" | "failed";
  readonly remote?: true;
}
