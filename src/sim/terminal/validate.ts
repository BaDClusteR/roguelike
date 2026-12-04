import { daysInMonth } from "../core/calendar";
import { isScriptKey } from "../script/types";
import { scriptValidator, validateScriptLine } from "../script/validate";
import type { ContentRegistry } from "../templates";

export function validateTerminals(
  content: ContentRegistry,
  keyExists?: (key: string) => boolean,
): void {
  for (const [id, terminal] of Object.entries(content.terminals ?? {})) {
    if (!terminal || !isScriptKey(id) || !id.startsWith("terminal.") || id.length <= 9) {
      throw new Error(`Invalid terminal template ${id}.`);
    }
    const validate = scriptValidator(content, id, keyExists);
    validate.message(terminal.nameKey, "terminal name");
    if (
      terminal.durability !== undefined &&
      (!Number.isSafeInteger(terminal.durability) || terminal.durability < 1)
    ) {
      throw new Error(`Invalid durability for ${id}.`);
    }
    if (terminal.access) {
      validate.condition(terminal.access);
    }
    if (terminal.deniedKey !== undefined) {
      validate.message(terminal.deniedKey, "access rejection");
    }
    const protection = terminal.protection;
    if (protection) {
      if (
        !content.hackLevels?.[protection.level] ||
        (protection.entrance !== undefined && protection.entrance !== true) ||
        (protection.password !== undefined &&
          (protection.password !== true || !protection.entrance)) ||
        !(protection.mail ?? []).every((key) => terminal.mail.some(({ id }) => key === id)) ||
        !(protection.actions ?? []).every((key) => terminal.actions.some(({ id }) => key === id))
      ) {
        throw new Error(`Invalid protection for ${id}.`);
      }
      if (protection.onFailure) {
        validate.script({ do: protection.onFailure });
      }
    }
    function validateIds(entries: readonly { readonly id: string }[]): void {
      const ids = new Set<string>();
      for (const { id: entry } of entries) {
        if (!isScriptKey(entry) || entry.includes(".") || ids.has(entry)) {
          throw new Error(`Invalid or duplicate entry ${entry} in ${id}.`);
        }
        ids.add(entry);
      }
    }
    validateIds(terminal.mail);
    validateIds(terminal.actions);
    for (const mail of terminal.mail) {
      const { year, month, day, hour, minute } = mail.date;
      if (
        ![year, month, day, hour, minute].every(Number.isSafeInteger) ||
        year < 1 ||
        month < 1 ||
        month > 12 ||
        day < 1 ||
        day > daysInMonth(year, month) ||
        hour < 0 ||
        hour > 23 ||
        minute < 0 ||
        minute > 59 ||
        (mail.tone !== undefined && mail.tone !== "psi")
      ) {
        throw new Error(`Invalid mail ${mail.id} in ${id}.`);
      }
      validate.message(mail.senderKey, "mail sender");
      validate.message(mail.subjectKey, "mail subject");
      validateScriptLine(content, id, mail, keyExists);
      if (mail.if) {
        validate.condition(mail.if);
      }
      if (mail.onRead) {
        validate.script(mail.onRead);
      }
    }
    for (const action of terminal.actions) {
      validate.message(action.nameKey, "action name");
      validate.message(action.resultKey, "action result");
      if (action.doorSwitch) {
        if (!isScriptKey(action.doorSwitch.tag) || action.do.length || action.once) {
          throw new Error(`Invalid door switch ${action.id} in ${id}.`);
        }
        validate.message(action.doorSwitch.openedKey, "door opened");
        validate.message(action.doorSwitch.closedKey, "door closed");
      }
      if (action.deniedKey !== undefined) {
        validate.message(action.deniedKey, "action rejection");
      }
      if (
        (action.once !== undefined && action.once !== true) ||
        (action.confirm !== undefined && action.confirm !== true)
      ) {
        throw new Error(`Invalid action ${action.id} in ${id}.`);
      }
      validate.script(action);
    }
  }
}
