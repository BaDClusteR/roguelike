import { Rng } from "../core/rng";
import { activityOf } from "../rules/activity";
import { chebyshevDistance } from "../core/geometry";
import { ACTION_COST } from "../core/time";
import { dialogNode, talkerFor, talkTarget } from "../dialog/dialog";
import type { GameEvent } from "../events/event";
import { checkCondition, runEffects } from "../script/effects";
import type { ScriptContext } from "../script/effects";
import type { Actor } from "../state/state";
import type { DialogCommand, DevDialogCommand, RejectedCommand } from "./command";

export function executeDialog(
  actor: Actor,
  command: DialogCommand | DevDialogCommand,
  deps: Omit<ScriptContext, "subject" | "rng">,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  const { state, content, trace } = deps;
  const { core, location } = state;
  const { interaction, time: at } = core;
  const context = { ...deps, subject: actor, rng: new Rng(core.rng) };
  const type = command.type === "dev.dialog" ? "talk" : command.type;
  const scheduled = actor.actor.nextActAt + ACTION_COST[type];
  if (!Number.isSafeInteger(scheduled)) {
    return { ok: false, reason: "command.invalidTime" };
  }

  if (command.type === "talk" || command.type === "dev.dialog") {
    if (interaction) {
      return { ok: false, reason: "command.interactionActive" };
    }
    const target = command.type === "talk" ? location.entities[command.target] : undefined;
    if (
      target?.position &&
      actor.position &&
      chebyshevDistance(target.position, actor.position) === 1 &&
      activityOf(content, target, at, location) === "sleep"
    ) {
      return { ok: false, reason: "command.npcAsleep" };
    }
    const npc =
      command.type === "talk"
        ? talkTarget(state, content, actor, command.target)
        : Object.values(location.entities).find(
            (entity) =>
              talkerFor(content, entity) === command.dialog &&
              talkTarget(state, content, actor, entity.id),
          );
    const dialog = npc && talkerFor(content, npc);
    if (!npc || !dialog) {
      return { ok: false, reason: "command.noTalker" };
    }
    const template = content.dialogs?.[dialog];
    const starts =
      template?.starts.filter((candidate) =>
        checkCondition(candidate.if, { ...context, speaker: npc }),
      ) ?? [];
    const start = template?.randomStart && starts.length > 1 ? context.rng.pick(starts) : starts[0];
    if (!start) {
      return { ok: false, reason: "command.dialogUnavailable" };
    }
    if (actor.combat) {
      delete actor.combat.reloadItem;
    }
    core.interaction = { kind: "dialog", npcId: npc.id, dialogId: dialog, nodeId: start.node };
    actor.actor.nextActAt = scheduled;
    trace?.("dialog", () => ({
      key: "dev.trace.dialog.start",
      params: { dialog, node: start.node, npc: npc.id },
    }));
    return { ok: true, events: [{ type: "dialogStarted", actor: actor.id, at, npc: npc.id }] };
  }

  if (interaction?.kind !== "dialog") {
    return { ok: false, reason: "command.noDialog" };
  }
  const { dialogId, nodeId, npcId: npc } = interaction;
  const end = { type: "dialogEnded", actor: actor.id, at, npc } as const;
  if (command.type === "endInteraction") {
    delete core.interaction;
    return { ok: true, events: [end] };
  }
  const choice =
    command.node === nodeId &&
    dialogNode(content, interaction)?.choices.find(({ id }) => id === command.choice);
  if (!choice || !checkCondition(choice.if, { ...context, speaker: location.entities[npc] })) {
    return { ok: false, reason: "command.dialogChoiceUnavailable" };
  }
  actor.actor.nextActAt = scheduled;
  const events: GameEvent[] = [
    {
      type: "dialogChosen",
      actor: actor.id,
      at,
      npc,
      dialog: dialogId,
      node: nodeId,
      choice: choice.id,
    },
  ];
  trace?.("dialog", () => ({
    key: "dev.trace.dialog.choice",
    params: { dialog: dialogId, node: nodeId, choice: choice.id },
  }));
  events.push(...runEffects(choice.do ?? [], context));
  if (core.interaction === interaction) {
    if (choice.next) {
      core.interaction = { ...interaction, nodeId: choice.next };
    } else {
      delete core.interaction;
      events.push(end);
    }
  }
  if (core.interaction?.kind === "dialog") {
    const handover = events.find((event) => event.type === "parleyHandover");
    const turn = {
      node: nodeId,
      choice: choice.id,
      ...(handover && { handover: handover.items }),
    };
    core.interaction = {
      ...core.interaction,
      history: [...(interaction.history ?? []), turn],
    };
  }
  return { ok: true, events };
}
