import type { QuestId } from "../quests/types";
import type { Point } from "../core/geometry";
import { Rng } from "../core/rng";

import type { GameEvent } from "../events/event";
import { checkCondition, runEffects } from "./effects";
import type { ScriptContext } from "./effects";
import { inZone } from "./types";
import type { EventPattern, Trigger } from "./types";

function entryPoints(
  event: GameEvent,
  context: Pick<ScriptContext, "state">,
): { from?: Point; to?: Point } {
  if (event.type === "actorMoved") {
    return { from: event.from, to: event.to };
  }
  if (event.type === "actorSpawned") {
    return { to: event.position };
  }
  if (event.type === "actorArrived") {
    return { to: event.traveler.position };
  }
  if (event.type === "locationEntered") {
    return { to: context.state.location.entities[event.actor]?.position };
  }
  return {};
}

export function matchesTrigger(
  pattern: EventPattern,
  event: GameEvent,
  context: Pick<ScriptContext, "state">,
): boolean {
  switch (pattern.type) {
    case "weatherChanged": {
      return event.type === "weatherChanged" && (!pattern.kind || event.weather === pattern.kind);
    }
    case "enterZone":
    case "enterCell": {
      if (pattern.playerOnly && event.actor !== context.state.core.playerId) {
        return false;
      }
      const { from, to } = entryPoints(event, context);
      if (!to) {
        return false;
      }
      if (pattern.type === "enterCell") {
        return (
          to.x === pattern.position.x &&
          to.y === pattern.position.y &&
          (from?.x !== to.x || from?.y !== to.y)
        );
      }
      const zone = context.state.location.zones?.[pattern.zone];
      return !!zone && inZone(to, zone) && (!from || !inZone(from, zone));
    }
    case "actorDied": {
      return event.type === "actorDied" && event.fallen.tag === pattern.tag;
    }
    case "itemPickedUp": {
      return (
        event.type === "itemPickedUp" && (pattern.item === undefined || event.item === pattern.item)
      );
    }
    case "locationEntered": {
      return (
        event.type === "locationEntered" &&
        (pattern.location === undefined || pattern.location === event.location)
      );
    }
    case "dialogChosen": {
      return (
        event.type === "dialogChosen" &&
        event.dialog === pattern.dialog &&
        event.node === pattern.node &&
        event.choice === pattern.choice
      );
    }
  }
}

export function runTrigger(
  trigger: Trigger,
  context: ScriptContext,
  permit = () => true,
): GameEvent[] {
  const { core, location } = context.state;
  const slot = JSON.stringify([location.id, trigger.id]);
  if ((trigger.once && core.firedTriggers?.[slot]) || !checkCondition(trigger.if, context)) {
    return [];
  }
  if (!permit()) {
    return [];
  }
  if (trigger.once) {
    (core.firedTriggers ??= {})[slot] = true;
  }
  context.trace?.("script", () => ({
    key: "dev.trace.script.trigger",
    params: { name: trigger.id },
  }));
  return [
    {
      type: "triggered",
      actor: context.subject?.id ?? core.playerId,
      at: core.time,
      trigger: trigger.id,
    },
    ...runEffects(trigger.do, context),
  ];
}

export function scriptEvents(
  state: ScriptContext["state"],
  event: GameEvent,
  context: Omit<ScriptContext, "state" | "rng" | "subject">,
  permit: () => boolean,
): GameEvent[] {
  const actor = event.type === "actorDied" ? (event.killer ?? state.core.playerId) : event.actor;
  const script = {
    ...context,
    state,
    rng: new Rng(state.core.rng),
    subject: state.location.entities[actor],
  };
  const events = (state.location.triggers ?? []).flatMap((trigger) =>
    matchesTrigger(trigger.on, event, script) ? runTrigger(trigger, script, permit) : [],
  );
  if (event.type !== "actorDied" && event.actor !== state.core.playerId) {
    return events;
  }
  const playerScript = { ...script, subject: state.location.entities[state.core.playerId] };
  for (const id of Object.keys(state.core.quests ?? {}) as QuestId[]) {
    const quest = state.core.quests?.[id];
    for (const trigger of context.content.quests?.[id]?.triggers ?? []) {
      if (
        quest?.status === "active" &&
        (!trigger.from || trigger.from.includes(quest.stage)) &&
        matchesTrigger(trigger.on, event, script) &&
        checkCondition(trigger.if, playerScript) &&
        permit()
      ) {
        events.push(...runEffects(trigger.do, playerScript));
      }
    }
  }
  return events;
}
