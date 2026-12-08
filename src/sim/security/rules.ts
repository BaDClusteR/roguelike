import { createRngState, deriveSeed, Rng } from "../core/rng";
import type { CoreState } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { TerminalId } from "../terminal/types";
import type { HackAttempt, HackDifficulty } from "./types";
import type { DoorCode } from "./types";
import { evaluateCondition } from "../script/conditions";
import type { ConditionContext } from "../script/conditions";

export function seededDoorCode(seed: string, key: string, code: DoorCode): string {
  const rng = new Rng(createRngState(deriveSeed(seed, "door-code", key)));
  return code.fixed ?? Array.from({ length: code.length }, () => String(rng.int(0, 9))).join("");
}

export function initializeDoorCodes(core: CoreState, content: ContentRegistry): void {
  for (const [key, code] of Object.entries(content.doorCodes ?? {})) {
    if (!code || typeof core.flags?.[key] === "string") {
      continue;
    }
    (core.flags ??= {})[key] = seededDoorCode(core.meta.worldSeed, key, code);
  }
}

export function scoreGuess(secret: string, guess: string): HackAttempt {
  let exact = 0;
  const remaining = new Map<string, number>();
  const outOfPlace: string[] = [];
  for (let index = 0; index < secret.length; index += 1) {
    const symbol = secret[index]!;
    const proposed = guess[index]!;
    if (symbol === proposed) {
      exact += 1;
    } else {
      remaining.set(symbol, (remaining.get(symbol) ?? 0) + 1);
      outOfPlace.push(proposed);
    }
  }
  let misplaced = 0;
  for (const symbol of outOfPlace) {
    const count = remaining.get(symbol) ?? 0;
    if (count > 0) {
      misplaced += 1;
      remaining.set(symbol, count - 1);
    }
  }
  return { guess, exact, misplaced };
}

export function hackAttempts(profile: HackDifficulty, intelligence: number): number {
  return profile.baseAttempts + Math.floor(Math.max(0, intelligence) / profile.intelligenceStep);
}

export function hackAccessFlag(id: TerminalId): string {
  return `${id}.access`;
}

export function terminalPassword(
  profile: HackDifficulty,
  seed: string,
  terminal: TerminalId,
): string {
  const rng = new Rng(createRngState(deriveSeed(seed, "terminal-password", terminal)));
  return Array.from({ length: profile.length }, () => rng.pick([...profile.alphabet])).join("");
}

export function hackLockFlag(id: TerminalId): string {
  return `${id}.lockedUntil`;
}

export function hackLockedUntil(
  id: TerminalId,
  core: { readonly flags?: Readonly<CoreState["flags"]> },
): number {
  const until = core.flags?.[hackLockFlag(id)];
  return typeof until === "number" ? until : 0;
}

export function hackGranted(id: TerminalId, context: ConditionContext): boolean {
  return context.state.core.flags?.[hackAccessFlag(id)] === true;
}

export function hackPrograms(context: ConditionContext) {
  return (context.content.hackPrograms ?? []).filter((program) =>
    evaluateCondition(program.if, context),
  );
}
