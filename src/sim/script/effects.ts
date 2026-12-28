import { isRoomLightCircuit, MAIN_CIRCUIT, powered } from "../world/facility";
import { generatorNoise } from "../commands/facility";
import { searchSurrendered } from "../commands/parley";
import { jumpDialog } from "../commands/dialog-turn";
import { changeParty } from "../commands/party-turn";
import { roomForCompanion } from "../rules/party";
import { changeQuest } from "../quests/progress";
import { merchantTemplate } from "../rules/trade";
import { restock } from "../trade/stock";
import { reputation, setReputation } from "../rules/reputation";
import { applyEffect } from "../commands/effects";
import { giveXp } from "../commands/progression";
import { spawnActor } from "../commands/spawn";
import { bresenhamLine, chebyshevDistance } from "../core/geometry";
import { cellPoint, isInBounds } from "../core/grid";
import type { Rng } from "../core/rng";
import type { Trace } from "../core/diagnostics";
import type { GameEvent } from "../events/event";
import { addStack, itemsNeeded } from "../rules/items";
import { tileAt } from "../rules/terrain";
import { learnZone } from "../rules/wounds";
import { EQUIP_SLOTS } from "../state/items";
import type { Entity, GameView } from "../state/state";
import type { SpatialIndex } from "../state/spatial-index";
import type { ContentRegistry } from "../templates";
import type { ConditionContext } from "./conditions";
import { evaluateCondition } from "./conditions";
import type { Condition, Effect } from "./types";
import { appointmentAllowed } from "../world/npc-travel";

export interface ScriptContext {
  readonly state: GameView;
  readonly content: ContentRegistry;
  readonly subject: Entity | undefined;
  readonly emitter?: Entity;
  readonly spatial: SpatialIndex;
  readonly rng: Rng;
  readonly trace?: Trace;
}

type Apply<K extends Effect["type"]> = (
  effect: Effect & { type: K },
  context: ScriptContext,
) => GameEvent[];

function partyEffect(
  effect: { readonly type: "joinParty" | "leaveParty"; readonly tag?: string },
  context: ScriptContext,
): GameEvent[] {
  const { state, content, subject } = context;
  const { core, location } = state;
  const follower = effect.tag
    ? Object.values(location.entities).find(({ tag }) => tag === effect.tag)
    : core.interaction?.kind === "dialog"
      ? location.entities[core.interaction.npcId]
      : undefined;
  const result = changeParty(state, content, subject, follower, effect.type === "joinParty");
  return result.ok
    ? result.events
    : [{ type: "scriptMessage", ...origin(context), textKey: result.reason }];
}

function origin({ state, subject }: ScriptContext) {
  return { actor: subject?.id ?? state.core.playerId, at: state.core.time };
}

function failure(context: ScriptContext, effect: Effect["type"]): GameEvent[] {
  return [{ type: "scriptError", ...origin(context), reason: "effect", detail: effect }];
}

export function checkCondition(
  condition: Condition | undefined,
  context: ConditionContext & Pick<ScriptContext, "trace">,
): boolean {
  const result = evaluateCondition(condition, context);
  if (condition) {
    context.trace?.("script", () => ({
      key: "dev.trace.script.condition",
      params: {
        actor: context.subject?.id ?? context.state.core.playerId,
        type: condition.type,
        result: Number(result),
      },
    }));
  }
  return result;
}

export const effectHandlers = {
  setPower({ circuit, on }, context) {
    const { location, core } = context.state;
    if (circuit === MAIN_CIRCUIT) {
      const id = location.facility?.id;
      const facility = id && core.world?.facilities?.[id];
      if (!facility) {
        return failure(context, "setPower");
      }
      if (facility.mainOn === on) {
        return [];
      }
      facility.mainOn = on;
    } else {
      if (!location.power || !Object.hasOwn(location.power, circuit)) {
        return failure(context, "setPower");
      }
      if (location.power[circuit] === on) {
        return [];
      }
      location.power[circuit] = on;
    }
    const events: GameEvent[] = [{ type: "powerChanged", ...origin(context), circuit, on }];
    const generator = Object.values(location.entities).find(
      ({ controls, position }) => position && controls?.circuit === circuit,
    );
    if (on && generator && !isRoomLightCircuit(circuit)) {
      events.push(generatorNoise(generator, core.time));
    }
    return events;
  },
  revealSite({ site }, { state }) {
    const entry = state.core.world?.sites?.[site];
    if (entry) {
      entry.known = true;
    }
    return [];
  },
  scheduleAppointment({ npc, from, to, location, place }, context) {
    const { core } = context.state;
    const world = core.world;
    const appointment = { from, to, location, place };
    if (!world || !appointmentAllowed(world, npc, appointment)) {
      return failure(context, "scheduleAppointment");
    }
    const entries = ((world.appointments ??= {})[npc] ??= []);
    const duplicate = entries.findIndex((entry) => entry.from === from && entry.to === to);
    if (duplicate >= 0) {
      entries.splice(duplicate, 1);
    }
    entries.push(appointment);
    return [];
  },
  searchSurrendered({ found, empty }, context) {
    return searchSurrendered(context, found, empty);
  },
  startQuest: changeQuest,
  joinParty: partyEffect,
  hangUp(_effect, context) {
    const { core } = context.state;
    if (core.interaction?.kind === "dialog" && core.interaction.device !== undefined) {
      delete core.interaction;
    }
    delete core.parkedTalk;
    return [];
  },
  stepAside(_effect, context) {
    const {
      state: { core, location },
      subject,
      content,
      spatial,
    } = context;
    const ally =
      core.interaction?.kind === "dialog" ? location.entities[core.interaction.npcId] : undefined;
    if (!subject?.position || !ally?.position || ally.companion?.leaderId !== subject.id) {
      return failure(context, "stepAside");
    }
    const from = ally.position;
    const room = roomForCompanion(content, location, from, (point) => spatial.actorAt(point));
    const leader = subject.position;
    const to =
      room.find(
        (cell) =>
          (cell.x - from.x) * (from.y - leader.y) !== (cell.y - from.y) * (from.x - leader.x),
      ) ?? room[0];
    if (!to) {
      return [{ type: "scriptMessage", ...origin(context), textKey: "dialog.party.noRoom" }];
    }
    spatial.move(ally.id, from, to);
    ally.position = to;
    if (ally.combat) {
      delete ally.combat.aim;
      delete ally.combat.preparation;
    }
    return [{ type: "actorMoved", actor: ally.id, at: core.time, from, to }];
  },
  leaveParty: partyEffect,
  openTransfer(_effect, context) {
    const { core, location } = context.state;
    const target =
      core.interaction?.kind === "dialog" ? location.entities[core.interaction.npcId] : undefined;
    if (!target || !context.subject || target.companion?.leaderId !== context.subject.id) {
      return failure(context, "openTransfer");
    }
    core.interaction = { kind: "transfer", npcId: target.id };
    return [];
  },
  setQuestStage: changeQuest,
  finishQuest: changeQuest,
  journalEntry: changeQuest,
  markEntry: changeQuest,
  setQuestSource: changeQuest,
  openTrade(_effect, context) {
    const { state, content, subject } = context;
    const { core, location } = state;
    if (core.interaction?.kind !== "dialog" || subject?.id !== core.playerId) {
      return failure(context, "openTrade");
    }
    const merchant = location.entities[core.interaction.npcId];
    if (!merchant?.actor || !merchantTemplate(content, merchant)) {
      return failure(context, "openTrade");
    }
    const events = restock(state, content, merchant);
    if (events.some(({ type }) => type === "scriptError")) {
      return events;
    }
    core.interaction = { kind: "trade", merchantId: merchant.id };
    return [...events, { type: "tradeOpened", ...origin(context), merchant: merchant.id }];
  },
  changeReputation({ faction, delta, reasonKey }, { state: { core } }) {
    const reason = reasonKey ? ({ type: "words", textKey: reasonKey } as const) : undefined;
    return setReputation(core, faction, reputation(core, faction) + delta, reason);
  },
  setFlag({ key, value }, context) {
    const flags = (context.state.core.flags ??= {});
    flags[key] = value;
    return [{ type: "flagSet", ...origin(context), key, value }];
  },
  giveItem({ item, count = 1 }, context) {
    const { subject, content, state } = context;
    const stack = { templateId: item, count };
    if (!subject?.actor || !Number.isSafeInteger(state.core.nextId + itemsNeeded(content, stack))) {
      return failure(context, "giveItem");
    }
    if (
      !Number.isSafeInteger(
        count +
          (subject.inventory?.items.find(({ templateId }) => templateId === item)?.count ?? 0),
      )
    ) {
      return failure(context, "giveItem");
    }
    addStack(
      content,
      (subject.inventory ??= { items: [] }).items,
      stack,
      () => state.core.nextId++,
    );
    return [{ type: "scriptItemChanged", ...origin(context), item, delta: count }];
  },
  takeItem({ item, count = 1 }, context) {
    const { subject } = context;
    const inventory = subject?.inventory;
    if (!subject || !inventory || !evaluateCondition({ type: "hasItem", item, count }, context)) {
      return failure(context, "takeItem");
    }
    let remaining = count;
    for (const stack of inventory.items) {
      if (stack.templateId !== item || remaining === 0) {
        continue;
      }
      const taken = Math.min(stack.count, remaining);
      stack.count -= taken;
      remaining -= taken;
      if (stack.count === 0 && subject.equipment) {
        for (const slot of EQUIP_SLOTS) {
          if (subject.equipment[slot] === stack.id) {
            delete subject.equipment[slot];
          }
        }
      }
    }
    inventory.items = inventory.items.filter(({ count }) => count > 0);
    return [{ type: "scriptItemChanged", ...origin(context), item, delta: -count }];
  },
  giveXp({ amount }, context) {
    return context.subject?.actor
      ? giveXp(context.content, context.subject, context.state.core.time, amount)
      : failure(context, "giveXp");
  },
  setDoor({ tag, open, locked }, context) {
    const {
      state: { location },
      spatial,
    } = context;
    const match = Object.entries(location.doors ?? {}).find(([, door]) => door.tag === tag);
    if (!match) {
      return [];
    }
    const [key, door] = match;
    if (!powered(location, door.powered, context.state.core.world)) {
      return failure(context, "setDoor");
    }
    const index = Number(key);
    const position = cellPoint(index, location.width);
    const nextLocked = locked ?? (open === true ? false : !!door.locked);
    const nextOpen = !nextLocked && (open ?? door.open);
    if (!nextOpen && door.open && spatial.actorAt(position) !== undefined) {
      return failure(context, "setDoor");
    }
    const events: GameEvent[] = [];
    if (!!door.locked !== nextLocked) {
      if (nextLocked) {
        door.locked = true;
      } else {
        delete door.locked;
      }
      events.push({ type: "doorLockChanged", ...origin(context), position, locked: nextLocked });
    }
    if (door.open !== nextOpen) {
      door.open = nextOpen;
      location.tiles[index] = nextOpen ? door.openTile : door.closedTile;
      events.push({ type: nextOpen ? "doorOpened" : "doorClosed", ...origin(context), position });
    }
    return events;
  },
  toggleDoor({ tag }, context): GameEvent[] {
    const { location } = context.state;
    const match = Object.entries(location.doors ?? {}).find(([, door]) => door.tag === tag);
    if (!match) {
      return [];
    }
    const [cell, { open }] = match;
    if (open && context.spatial.actorAt(cellPoint(Number(cell), location.width)) !== undefined) {
      return [{ type: "scriptMessage", ...origin(context), textKey: "ui.terminal.doorBlocked" }];
    }
    return effectHandlers.setDoor({ type: "setDoor", tag, open: !open, locked: open }, context);
  },
  applyEffect({ effect, duration }, context) {
    const { state, content, subject } = context;
    return subject?.actor && subject.position
      ? applyEffect(state, content, subject, effect, { duration })
      : failure(context, "applyEffect");
  },
  spawn({ creature, at }, context) {
    const { state, spatial, content, rng } = context;
    const zone = state.location.zones?.[at];
    if (!zone) {
      return failure(context, "spawn");
    }
    const candidates = [];
    for (let y = zone.y; y < zone.y + zone.height; y += 1) {
      for (let x = zone.x; x < zone.x + zone.width; x += 1) {
        const point = { x, y };
        if (
          tileAt(content, state.location, point)?.passable &&
          spatial.actorAt(point) === undefined
        ) {
          candidates.push(point);
        }
      }
    }
    if (candidates.length === 0) {
      return failure(context, "spawn");
    }
    const result = spawnActor(state, content, spatial, creature, rng.pick(candidates));
    return result.ok ? result.events : failure(context, "spawn");
  },
  message({ textKey, important }, context) {
    return [
      { type: "scriptMessage", ...origin(context), textKey, ...(important ? { important } : {}) },
    ];
  },
  emitNoise({ kind, loudness }, context) {
    const emitter = context.emitter ?? context.subject;
    const position = emitter?.position;
    return position
      ? [
          {
            ...origin(context),
            type: "noiseEmitted",
            actor: emitter.id,
            position: { ...position },
            kind,
            loudness,
          },
        ]
      : failure(context, "emitNoise");
  },
  toggleLighting(_effect, context) {
    const { location } = context.state;
    location.lighting = location.lighting === "dark" ? "lit" : "dark";
    return [{ ...origin(context), type: "lightingChanged" }];
  },
  explode({ blast, position }, context) {
    const point = position ?? (context.emitter ?? context.subject)?.position;
    return point && isInBounds(context.state.location, point)
      ? [{ type: "blastTriggered", ...origin(context), position: { ...point }, blast }]
      : failure(context, "explode");
  },
  settle({ tag, zone: name, sit }, context) {
    const { state, content, spatial } = context;
    const { location, core } = state;
    const zone = location.zones?.[name];
    const entity = Object.values(location.entities).find((entry) => entry.tag === tag);
    if (!zone || !entity?.brain) {
      return failure(context, "settle");
    }
    // The middle of the zone is what everyone gathers round: a fire, a table.
    const focus = {
      x: zone.x + Math.floor(zone.width / 2),
      y: zone.y + Math.floor(zone.height / 2),
    };
    const exits = core.world?.locations[location.id]?.exits ?? [];
    const busy = new Set<number>();
    for (const other of Object.values(location.entities)) {
      if (other.position && other.id !== entity.id && (!other.actor || other.activity !== "sit")) {
        busy.add(other.position.x + other.position.y * location.width);
      }
    }
    // Something the courier could use there: a way out, a door, a thing, a terminal.
    const usable = (point: { x: number; y: number }) =>
      exits.some(({ position }) => position.x === point.x && position.y === point.y) ||
      !!location.doors?.[point.x + point.y * location.width] ||
      busy.has(point.x + point.y * location.width);
    const sitters = Object.values(location.entities).filter(
      (other) => other.id !== entity.id && other.activity === "sit" && other.position,
    );
    // Sitting down between somebody and the fire is rude, but better than standing.
    const blocks = (point: { x: number; y: number }) =>
      sitters.some(({ position }) =>
        bresenhamLine(position!, focus)
          .slice(1, -1)
          .some(({ x, y }) => x === point.x && y === point.y),
      );
    const seats: { x: number; y: number }[] = [];
    for (let y = zone.y; y < zone.y + zone.height; y += 1) {
      for (let x = zone.x; x < zone.x + zone.width; x += 1) {
        const point = { x, y };
        const standing = spatial.actorAt(point);
        if (
          isInBounds(location, point) &&
          tileAt(content, location, point)?.passable &&
          (standing === undefined || standing === entity.id) &&
          !usable(point)
        ) {
          seats.push(point);
        }
      }
    }
    const place = seats.sort(
      (a, b) =>
        Number(blocks(a)) - Number(blocks(b)) ||
        chebyshevDistance(a, focus) - chebyshevDistance(b, focus) ||
        a.y - b.y ||
        a.x - b.x,
    )[0];
    if (!place) {
      return failure(context, "settle");
    }
    entity.brain.memory = { ...entity.brain.memory, post: place };
    // From now on this place is home: the named NPC no longer heads back where it came from.
    const named = entity.tag ? core.world?.npcs?.[entity.tag] : undefined;
    if (named) {
      named.home = location.id;
      named.homePosition = { ...place };
    }
    if (sit) {
      entity.activity = "sit";
    } else {
      delete entity.activity;
    }
    return [];
  },
  jumpDialog({ dialog, node }, context) {
    return jumpDialog(dialog, node, context);
  },
  learnFact({ person, fact }, context) {
    const known = ((context.state.core.people ??= {})[person] ??= []);
    if (known.includes(fact)) {
      return [];
    }
    known.push(fact);
    return [{ type: "factLearned", ...origin(context), person, fact }];
  },
  learnWeakness({ creature, zone }, context) {
    learnZone(context.state.core, creature, zone);
    return [{ type: "weaknessLearned", ...origin(context), creature, zone }];
  },
} satisfies { [K in Effect["type"]]: Apply<K> };

export function runEffects(effects: readonly Effect[], context: ScriptContext): GameEvent[] {
  const events: GameEvent[] = [];
  for (const effect of effects) {
    context.trace?.("script", () => ({
      key: "dev.trace.script.effect",
      params: { actor: origin(context).actor, type: effect.type },
    }));
    const handler = effectHandlers[effect.type] as (
      effect: Effect,
      context: ScriptContext,
    ) => GameEvent[];
    const outcome = handler(effect, context);
    events.push(...outcome);
    if (outcome.some(({ type }) => type === "scriptError")) {
      break;
    }
  }
  return events;
}
