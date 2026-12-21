import { isDumpWord } from "./dump";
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
      !between(level.alarm, 1, 999) ||
      !between(level.techniqueStep, 1, 100) ||
      !between(level.techniqueAlarm, 0, 100) ||
      Object.values(level.noise).some((value) => !between(value, 0, 999)) ||
      Object.values(level.ticks).some((value) => !between(value, 1, Number.MAX_SAFE_INTEGER)) ||
      !between(level.lockoutTicks, 1, Number.MAX_SAFE_INTEGER)
    ) {
      throw new Error(`Invalid hack difficulty ${id}.`);
    }
  }
  const { hackWords } = content;
  if (content.hackLevels && !hackWords) {
    throw new Error("No words for the terminals.");
  }
  if (hackWords) {
    const { themes, service } = hackWords;
    const words = [...themes.flatMap((theme) => theme.words), ...service];
    if (
      !themes.length ||
      new Set(words).size !== words.length ||
      !words.every(isDumpWord) ||
      themes.some((theme) => !theme.words.length) ||
      // Enough to fill the memory even when the password has no words of its length.
      service.length < 8 + 2
    ) {
      throw new Error("Invalid words for the terminals.");
    }
    for (const { hintKey } of themes) {
      scriptValidator(content, hintKey, keyExists).message(hintKey, "hint");
    }
  }
  const ids = new Set<string>();
  for (const program of content.hackPrograms ?? []) {
    const { id } = program;
    if (!isScriptKey(id) || ids.has(id) || !between(program.uses, 1, 10)) {
      throw new Error(`Invalid hacking program ${id}.`);
    }
    ids.add(id);
    const validate = scriptValidator(content, id, keyExists);
    validate.message(program.nameKey, "program");
    validate.condition(program.if);
  }
}
