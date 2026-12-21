import { createRngState, deriveSeed, Rng } from "../core/rng";
import type { CoreState } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { TerminalId } from "../terminal/types";
import { seededPassword } from "./dump";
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

export function hackAccessFlag(id: TerminalId): string {
  return `${id}.access`;
}

/** The word that opens a terminal for anybody who knows it; nothing without a list of words. */
export function terminalPassword(
  content: ContentRegistry,
  seed: string,
  terminal: TerminalId,
): string | undefined {
  return content.hackWords && seededPassword(content.hackWords, seed, terminal).secret;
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
