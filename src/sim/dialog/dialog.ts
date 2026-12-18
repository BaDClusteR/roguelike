import { chebyshevDistance } from "../core/geometry";
import type { EntityId } from "../core/ids";
import { areHostile } from "../rules/relations";
import { activityOf } from "../rules/activity";
import { evaluateCondition } from "../script/conditions";
import type { ConditionContext } from "../script/conditions";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import { DIALOG_END, findChoice, findLine } from "./steps";
import type { DialogInteraction, DialogStep } from "./types";

export function talkerFor(content: ContentRegistry, npc: DeepReadonly<Entity>) {
  if (npc.companion && content.party) {
    return content.party.dialog;
  }
  if (npc.combat?.morale === "surrender" && content.surrenderDialog) {
    return content.surrenderDialog;
  }
  if (npc.combat?.parley?.spared && content.sparedDialog) {
    return content.sparedDialog;
  }
  return npc.talker ?? creatureTemplate(content, npc.templateId)?.talker;
}

export function talkTarget(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  actor: DeepReadonly<Entity>,
  id: EntityId,
) {
  const target = state.location.entities[id];
  if (
    actor.position &&
    target?.actor &&
    target.position &&
    target.id !== actor.id &&
    activityOf(content, target, state.core.time, state.location) !== "sleep" &&
    chebyshevDistance(actor.position, target.position) === 1 &&
    talkerFor(content, target) &&
    !areHostile(content, actor, target, state.core, state.location.entities)
  ) {
    return target;
  }
}

/** What the open conversation shows now. */
export function dialogView(interaction: DialogInteraction, context: ConditionContext) {
  const template = context.content.dialogs?.[interaction.dialogId];
  const { lines, choices } =
    interaction.lines && interaction.choices
      ? { lines: interaction.lines, choices: interaction.choices }
      : reread(template?.nodes[interaction.nodeId] ?? [], {
          ...context,
          speaker: context.state.location.entities[interaction.npcId],
        });
  return {
    lines: lines.flatMap((id) => findLine(template, id) ?? []),
    choices: choices.flatMap((id) => findChoice(template, interaction.nodeId, id) ?? []),
  };
}

// A conversation from an older save does not remember what was said: read the place again
// without its effects.
function reread(steps: readonly DialogStep[], context: ConditionContext) {
  const lines: string[] = [];
  const choices: string[] = [];
  function read(steps: readonly DialogStep[]): void {
    for (const step of steps) {
      if (step.type === "line") {
        lines.push(step.id);
      } else if (step.type === "choice") {
        choices.push(step.id);
      } else if (step.type === "if") {
        read((evaluateCondition(step.if, context) ? step.then : step.else) ?? []);
      } else if (step.type === "random") {
        read(step.of.slice(0, 1));
      }
    }
  }
  read(steps);
  return { lines, choices: withFarewell(choices) };
}

export function withFarewell(choices: readonly string[]): readonly string[] {
  return choices.includes(DIALOG_END) ? choices : [...choices, DIALOG_END];
}
