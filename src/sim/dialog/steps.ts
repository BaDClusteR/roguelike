import type { Effect } from "../script/types";
import type { ContentRegistry } from "../templates";
import type { DialogChoice, DialogSpeech, DialogStep, DialogTemplate } from "./types";

/** The place every conversation has: going there ends it. */
export const DIALOG_END = "bye";

export const farewell: DialogChoice = {
  id: DIALOG_END,
  textKey: "dialog.bye",
  leads: "away",
};

/** Every step of a place, including those behind conditions. */
export function* allSteps(steps: readonly DialogStep[]): Generator<DialogStep> {
  for (const step of steps) {
    yield step;
    if (step.type === "if") {
      yield* allSteps(step.then);
      yield* allSteps(step.else ?? []);
    } else if (step.type === "random") {
      yield* allSteps(step.of);
    }
  }
}

function nodeSteps(template: DialogTemplate | undefined, node: string): readonly DialogStep[] {
  return template && Object.hasOwn(template.nodes, node) ? template.nodes[node]! : [];
}

export function findChoice(
  template: DialogTemplate | undefined,
  node: string,
  id: string,
): DialogChoice | undefined {
  for (const step of allSteps(nodeSteps(template, node))) {
    if (step.type === "choice" && step.id === id) {
      return step;
    }
  }
  return id === DIALOG_END && nodeSteps(template, node).length ? farewell : undefined;
}

export function findLine(
  template: DialogTemplate | undefined,
  id: string,
): DialogSpeech | undefined {
  for (const step of allSteps(nodeSteps(template, id.split(".")[0] ?? ""))) {
    if (step.type === "line" && step.id === id) {
      return step;
    }
  }
}

export function dialogEffects(content: ContentRegistry): Effect[] {
  return Object.values(content.dialogs ?? {}).flatMap((dialog) =>
    Object.values(dialog?.nodes ?? {}).flatMap((steps) =>
      [...allSteps(steps)].flatMap((step) => (step.type === "do" ? [step.effect] : [])),
    ),
  );
}

/** All the lines of a place that do not depend on anything, for turns from older saves. */
export function spokenLines(template: DialogTemplate | undefined, node: string): string[] {
  return nodeSteps(template, node).flatMap((step) => (step.type === "line" ? [step.id] : []));
}
