import { Rng } from "../core/rng";
import { activityOf } from "../rules/activity";
import { chebyshevDistance } from "../core/geometry";
import { ACTION_COST } from "../core/time";
import { dialogSpeaker, dialogView, talkerFor, talkTarget, withFarewell } from "../dialog/dialog";
import { pickBark } from "../dialog/chatter";
import { DIALOG_END } from "../dialog/steps";
import type { DialogId, DialogStep } from "../dialog/types";
import { walkieCall } from "../rules/walkie";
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
    // A talk on the walkie is set aside for a face-to-face one and comes back after it.
    if (interaction && !(interaction.kind === "dialog" && interaction.device !== undefined)) {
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
    const bark = npc && !dialog ? pickBark(content, state, npc, actor, context.rng) : undefined;
    const person = bark && location.entities[npc!.id];
    if (npc?.position && person) {
      person.lastBark = bark.id;
      actor.actor.nextActAt = scheduled;
      return {
        ok: true,
        events: [
          { type: "barkSpoken", actor: npc.id, at, position: { ...npc.position }, line: bark },
        ],
      };
    }
    if (!npc || !dialog) {
      return { ok: false, reason: "command.noTalker" };
    }
    const start = content.dialogs?.[dialog]?.start;
    if (!start) {
      return { ok: false, reason: "command.dialogUnavailable" };
    }
    if (actor.combat) {
      delete actor.combat.reloadItem;
    }
    core.interaction = { kind: "dialog", npcId: npc.id, dialogId: dialog, nodeId: start };
    actor.actor.nextActAt = scheduled;
    trace?.("dialog", () => ({
      key: "dev.trace.dialog.start",
      params: { dialog, node: start, npc: npc.id },
    }));
    return {
      ok: true,
      events: [
        { type: "dialogStarted", actor: actor.id, at, npc: npc.id },
        ...enterNode(start, context),
      ],
    };
  }

  if (command.type === "callWalkie") {
    if (interaction) {
      return { ok: false, reason: "command.interactionActive" };
    }
    const item = actor.inventory?.items.find(({ id }) => id === command.item);
    const call = walkieCall(content, state, item);
    const start = call && content.dialogs?.[call.dialog]?.start;
    if (!item || !call || !start) {
      return { ok: false, reason: item ? "command.walkieSilent" : "command.noItem" };
    }
    core.interaction = {
      kind: "dialog",
      npcId: actor.id,
      device: item.id,
      dialogId: call.dialog,
      nodeId: start,
    };
    actor.actor.nextActAt = scheduled;
    return { ok: true, events: enterNode(start, context) };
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
  const view = dialogView(interaction, {
    ...context,
    speaker: dialogSpeaker(interaction, location.entities),
  });
  const choice = command.node === nodeId && view.choices.find(({ id }) => id === command.choice);
  if (!choice) {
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
  if (!choice.next) {
    delete core.interaction;
    events.push(end);
    return { ok: true, events };
  }
  events.push(...enterNode(choice.next, context));
  if (core.interaction?.kind === "dialog") {
    const handover = events.find((event) => event.type === "parleyHandover");
    const turn = {
      node: nodeId,
      choice: choice.id,
      lines: view.lines.map(({ id }) => id),
      ...(handover && { handover: handover.items }),
    };
    core.interaction = {
      ...core.interaction,
      history: [...(interaction.history ?? []), turn],
    };
  }
  return { ok: true, events };
}

/** Runs a place of the open conversation like a function: says, does, and gathers the replies. */
function enterNode(start: string, context: ScriptContext): GameEvent[] {
  const { core, location } = context.state;
  const opened = core.interaction;
  if (opened?.kind !== "dialog") {
    return [];
  }
  const { dialogId, npcId } = opened;
  const partner = { npcId, ...(opened.device !== undefined && { device: opened.device }) };
  const nodes = context.content.dialogs?.[dialogId]?.nodes ?? {};
  const events: GameEvent[] = [];
  const lines: string[] = [];
  let choices: string[] = [];
  let nodeId = start;
  let next: string | undefined = start;
  let waiting = false;

  // Returns false when the rest of the place has to be skipped.
  function run(steps: readonly DialogStep[]): boolean {
    for (const step of steps) {
      switch (step.type) {
        case "line": {
          lines.push(step.id);
          break;
        }
        case "choice": {
          choices.push(step.id);
          break;
        }
        case "goto": {
          next = step.node;
          return false;
        }
        case "wait": {
          waiting = true;
          break;
        }
        case "random": {
          if (!run([context.rng.pick(step.of)])) {
            return false;
          }
          break;
        }
        case "if": {
          const speaker = dialogSpeaker(partner, location.entities);
          const branch = checkCondition(step.if, { ...context, speaker }) ? step.then : step.else;
          if (!run(branch ?? [])) {
            return false;
          }
          break;
        }
        case "do": {
          const outcome = runEffects([step.effect], context);
          events.push(...outcome);
          const { interaction } = core;
          // Trade and exchange take the conversation over, a search sends it to another place.
          if (interaction?.kind !== "dialog") {
            return false;
          }
          if (interaction.nodeId !== nodeId) {
            next = interaction.nodeId;
            return false;
          }
          if (outcome.some(({ type }) => type === "scriptError")) {
            return false;
          }
          break;
        }
      }
    }
    return true;
  }

  while (next !== undefined && next !== DIALOG_END) {
    nodeId = next;
    next = undefined;
    choices = [];
    waiting = false;
    core.interaction = { ...opened, nodeId };
    run(nodes[nodeId] ?? []);
  }
  if (core.interaction?.kind !== "dialog") {
    return events;
  }
  if (next === DIALOG_END) {
    choices = [];
  }
  if (waiting) {
    core.interaction = { ...core.interaction, lines, choices };
  } else if (lines.length || choices.length) {
    core.interaction = { ...core.interaction, lines, choices: [...withFarewell(choices)] };
  } else {
    delete core.interaction;
    events.push({ type: "dialogEnded", actor: core.playerId, at: core.time, npc: npcId });
  }
  return events;
}

/**
 * Something happened that the other side of an open conversation hears about: it moves to another
 * place of the talk, says what is there and offers new replies.
 */
export function jumpDialog(dialog: DialogId, node: string, context: ScriptContext): GameEvent[] {
  const { core } = context.state;
  const open = core.interaction;
  if (open?.kind === "dialog" && open.dialogId === dialog) {
    return enterNode(node, context);
  }
  // A talk set aside under a keypad hears it too, and stays aside.
  const parked = core.parkedTalk;
  if (parked?.dialogId !== dialog) {
    return [];
  }
  core.interaction = parked;
  const events = enterNode(node, context);
  const moved = core.interaction;
  if (moved?.kind === "dialog") {
    core.parkedTalk = moved;
  } else {
    delete core.parkedTalk;
  }
  if (open) {
    core.interaction = open;
  } else {
    delete core.interaction;
  }
  return events;
}
