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
import type { DialogInteraction } from "./types";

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

export function dialogNode(content: ContentRegistry, interaction: DialogInteraction) {
  return content.dialogs?.[interaction.dialogId]?.nodes[interaction.nodeId];
}

export function availableChoices(interaction: DialogInteraction, context: ConditionContext) {
  const speaker = context.state.location.entities[interaction.npcId];
  return (
    dialogNode(context.content, interaction)?.choices.filter((choice) =>
      evaluateCondition(choice.if, { ...context, speaker }),
    ) ?? []
  );
}
