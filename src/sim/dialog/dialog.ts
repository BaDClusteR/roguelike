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
import { barksOf } from "./chatter";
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
    (talkerFor(content, target) || barksOf(content, target)) &&
    !areHostile(content, actor, target, state.core, state.location.entities)
  ) {
    return target;
  }
}

/** Who speaks with the hero; a voice from a device belongs to nobody around. */
export function dialogSpeaker<Person>(
  interaction: Pick<DialogInteraction, "npcId" | "device">,
  entities: Readonly<Record<EntityId, Person>>,
): Person | undefined {
  return interaction.device === undefined ? entities[interaction.npcId] : undefined;
}

/** What the open conversation shows now. */
export function dialogView(interaction: DialogInteraction, context: ConditionContext) {
  const template = context.content.dialogs?.[interaction.dialogId];
  const { lines, choices } =
    interaction.lines && interaction.choices
      ? { lines: interaction.lines, choices: interaction.choices }
      : reread(template?.nodes[interaction.nodeId] ?? [], {
          ...context,
          speaker: dialogSpeaker(interaction, context.state.location.entities),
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
  let waiting = false;
  function read(steps: readonly DialogStep[]): void {
    for (const step of steps) {
      if (step.type === "wait") {
        waiting = true;
      } else if (step.type === "line") {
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
  return { lines, choices: waiting ? choices : withFarewell(choices) };
}

export function withFarewell(choices: readonly string[]): readonly string[] {
  return choices.includes(DIALOG_END) ? choices : [...choices, DIALOG_END];
}
