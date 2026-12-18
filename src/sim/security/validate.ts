import { isScriptKey } from "../script/types";
import { scriptValidator } from "../script/validate";
import type { ContentRegistry } from "../templates";

const between = (value: number, min: number, max: number) =>
  Number.isSafeInteger(value) && value >= min && value <= max;

export function validateSecurity(
  content: ContentRegistry,
  keyExists?: (key: string) => boolean,
): void {
  for (const [key, code] of Object.entries(content.doorCodes ?? {})) {
    if (
      !isScriptKey(key) ||
      !code ||
      !between(code.length, 1, 8) ||
      (code.fixed !== undefined &&
        (!/^\d+$/u.test(code.fixed) || code.fixed.length !== code.length))
    ) {
      throw new Error(`Invalid door code ${key}.`);
    }
  }
  const lockout = content.keypadLockout;
  if (
    lockout &&
    (!between(lockout.failures, 1, 99) ||
      !between(lockout.ticks, 1, Number.MAX_SAFE_INTEGER) ||
      (lockout.alarm !== undefined && !between(lockout.alarm, 1, lockout.ticks)))
  ) {
    throw new Error("Invalid keypad lockout.");
  }
  for (const [id, level] of Object.entries(content.hackLevels ?? {})) {
    if (
      !level ||
      !between(Number(id), 1, 99) ||
      !/^[0-9A-Z]{2,36}$/u.test(level.alphabet) ||
      new Set(level.alphabet).size !== level.alphabet.length ||
      !between(level.length, 1, 8) ||
      !between(level.baseAttempts, 1, 99) ||
      !between(level.intelligenceStep, 1, 100) ||
      !between(level.attemptTicks, 1, Number.MAX_SAFE_INTEGER) ||
      !between(level.lockoutTicks, 1, Number.MAX_SAFE_INTEGER)
    ) {
      throw new Error(`Invalid hack difficulty ${id}.`);
    }
  }
  const ids = new Set<string>();
  for (const program of content.hackPrograms ?? []) {
    const { id, effect } = program;
    if (
      !isScriptKey(id) ||
      ids.has(id) ||
      !between(program.uses, 1, 10) ||
      (effect.type === "attempts" && !between(effect.amount, 1, 20)) ||
      (effect.type === "exclude" && !between(effect.count, 1, 35))
    ) {
      throw new Error(`Invalid hacking program ${id}.`);
    }
    ids.add(id);
    const validate = scriptValidator(content, id, keyExists);
    validate.message(program.nameKey, "program");
    validate.condition(program.if);
  }
}
