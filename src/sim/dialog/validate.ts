import { scriptValidator, validateScriptLine } from "../script/validate";
import { isScriptKey } from "../script/types";
import type { ContentRegistry } from "../templates";
import { allSteps, DIALOG_END } from "./steps";
import type { ParsedDialog } from "./parse";
import type { DialogStep, DialogTemplate } from "./types";

function destinations(step: DialogStep): string[] {
  if (step.type === "goto") {
    return [step.node];
  }
  if (step.type === "choice") {
    return step.next ? [step.next] : [];
  }
  return step.type === "do" && step.effect.type === "searchSurrendered"
    ? [step.effect.found, step.effect.empty]
    : [];
}

/** What a step mentions has to exist: items, quests and their stages, sites, names in the words. */
function validateStep(
  content: ContentRegistry,
  id: string,
  step: DialogStep,
  keyExists?: (key: string) => boolean,
): void {
  const validate = scriptValidator(content, id, keyExists);
  if (step.type === "line" || step.type === "choice") {
    validateScriptLine(content, id, step, keyExists);
  } else if (step.type === "if") {
    validate.condition(step.if);
  } else if (step.type === "do") {
    validate.script({ do: [step.effect] });
  }
}

/** The same check for a conversation that is being written: tells the file and the line. */
export function validateDialogSource(
  content: ContentRegistry,
  { sources }: Pick<ParsedDialog, "sources">,
  keyExists?: (key: string) => boolean,
): void {
  for (const { at, step } of sources) {
    validateStep(content, at, step, keyExists);
  }
}

/** Words over the head only sound: they offer no replies and change nothing. */
function requireOnlyLines(id: string, dialog: DialogTemplate): void {
  const wrong = Object.values(dialog.nodes)
    .flatMap((steps) => [...allSteps(steps)])
    .find(({ type }) => type !== "line" && type !== "if" && type !== "random");
  if (wrong) {
    throw new Error(`Invalid lines ${id}: only words and conditions are allowed.`);
  }
}

export function validateDialogs(
  content: ContentRegistry,
  keyExists?: (key: string) => boolean,
): void {
  for (const id of [content.surrenderDialog, content.sparedDialog]) {
    if (id && !content.dialogs?.[id]) {
      throw new Error(`Unknown dialogue ${id}.`);
    }
  }
  for (const creature of Object.values(content.creatures)) {
    if (creature?.talker && !content.dialogs?.[creature.talker]) {
      throw new Error(`Unknown dialogue ${creature.talker} for ${creature.id}.`);
    }
  }
  for (const creature of Object.values(content.creatures)) {
    const group = creature?.barks && content.dialogs?.[creature.barks];
    if (creature?.barks && !group) {
      throw new Error(`Unknown group of lines ${creature.barks} for ${creature.id}.`);
    }
    if (group) {
      requireOnlyLines(creature.barks!, group);
    }
  }
  for (const [id, chat] of Object.entries(content.chats ?? {})) {
    const dialog = content.dialogs?.[chat.dialog];
    if (!dialog || !isScriptKey(id) || chat.chance < 1 || chat.chance > 100) {
      throw new Error(`Invalid talk ${id}.`);
    }
    requireOnlyLines(chat.dialog, dialog);
    if (chat.if) {
      scriptValidator(content, `talk ${id}`, keyExists).condition(chat.if);
    }
  }
  for (const { dialog, barks } of content.walkie?.calls ?? []) {
    const group = barks && content.dialogs?.[barks];
    if (!content.dialogs?.[dialog] || (barks && !group)) {
      throw new Error(`Unknown words for the walkie-talkie: ${dialog}.`);
    }
    if (group) {
      requireOnlyLines(barks, group);
    }
  }
  for (const [id, dialog] of Object.entries(content.dialogs ?? {})) {
    function require(test: unknown, detail: string): asserts test {
      if (!test) {
        throw new Error(`Invalid dialogue ${id}: ${detail}.`);
      }
    }
    require(dialog && isScriptKey(id) && id.startsWith("dialog."), "invalid template");
    const { nodes, start } = dialog;
    const known = (name: string) => name === DIALOG_END || Object.hasOwn(nodes, name);
    require(Object.hasOwn(nodes, start), `unknown start node ${start}`);
    for (const [name, steps] of Object.entries(nodes)) {
      require(isScriptKey(name) && name !== DIALOG_END, `invalid node ${name}`);
      const choices = new Set<string>();
      for (const step of allSteps(steps)) {
        for (const destination of destinations(step)) {
          require(known(destination), `unknown node ${destination}`);
        }
        validateStep(content, id, step, keyExists);
        if (step.type === "choice") {
          require(isScriptKey(step.id) &&
            !choices.has(step.id), `invalid or duplicate choice ${step.id}`);
          choices.add(step.id);
        } else if (step.type === "random") {
          require(step.of.length, "nothing to pick from");
        }
      }
    }
    const reachable = new Set<string>();
    const pending = [start, ...(dialog.entries ?? [])];
    while (pending.length) {
      const node = pending.pop()!;
      if (node !== DIALOG_END && !reachable.has(node)) {
        reachable.add(node);
        pending.push(...[...allSteps(nodes[node]!)].flatMap(destinations));
      }
    }
    for (const name of Object.keys(nodes)) {
      require(reachable.has(name), `unreachable node ${name}`);
    }
    // Jumps happen without the player, so a circle of them would never stop.
    function jump(name: string, path: readonly string[]): void {
      require(!path.includes(name), `endless goto through ${name}`);
      for (const step of allSteps(nodes[name] ?? [])) {
        if (step.type !== "choice") {
          for (const destination of destinations(step)) {
            jump(destination, [...path, name]);
          }
        }
      }
    }
    for (const name of Object.keys(nodes)) {
      jump(name, []);
    }
  }
}
