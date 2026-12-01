import { chebyshevDistance } from "../core/geometry";
import type { EntityId } from "../core/ids";
import { areHostile } from "../rules/relations";
import { evaluateCondition } from "../script/conditions";
import type { ConditionContext } from "../script/conditions";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import type { DialogInteraction } from "./types";

export function talkerFor(content: ContentRegistry, npc: DeepReadonly<Entity>) {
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
    chebyshevDistance(actor.position, target.position) === 1 &&
    talkerFor(content, target) &&
    !areHostile(content, actor, target, state.core)
  ) {
    return target;
  }
}

export function dialogNode(content: ContentRegistry, interaction: DialogInteraction) {
  return content.dialogs?.[interaction.dialogId]?.nodes[interaction.nodeId];
}

export function availableChoices(interaction: DialogInteraction, context: ConditionContext) {
  return (
    dialogNode(context.content, interaction)?.choices.filter((choice) =>
      evaluateCondition(choice.if, context),
    ) ?? []
  );
}
