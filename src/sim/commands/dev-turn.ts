import { changeParty } from "./party-turn";
import { validQuest, validQuestStage } from "../script/validate";
import { lockPlace, noteCodes } from "../security/codes";
import { merchantTemplate } from "../rules/trade";
import { restock } from "../trade/stock";
import { isKnownFaction, MIN_REPUTATION, MAX_REPUTATION, setReputation } from "../rules/reputation";
import type { Trace } from "../core/diagnostics";
import { runEffects } from "../script/effects";
import { runTrigger } from "../script/triggers";
import { isFlagValue, isScriptKey } from "../script/types";
import type { Point } from "../core/geometry";
import { isInBounds } from "../core/grid";
import type { GameEvent } from "../events/event";
import { carryingCapacity, effectiveStats, maximumHealth } from "../rules/combat";
import { Rng } from "../core/rng";
import { psiMaximum } from "../rules/psi";
import { addStack, inventoryWeight, itemsNeeded } from "../rules/items";
import { areHostile } from "../rules/relations";
import { MAX_NOISE } from "../rules/noise";
import { validBlast } from "../rules/blast";
import { tileAt } from "../rules/terrain";
import { syncVitals } from "../state/actor";
import type { SpatialIndex } from "../state/spatial-index";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import { combatant, removeActor } from "./actor-death";
import { startBleeding } from "./blood";
import { bodyZones } from "../rules/wounds";
import { inflictWound } from "./wounds";
import type {
  DevCommand,
  DevHackCommand,
  DevTerminalCommand,
  DevDialogCommand,
  DevWorldCommand,
  RejectedCommand,
  RejectReason,
} from "./command";
import { applyEffect, updateNeedEffects } from "./effects";
import { spawnActor } from "./spawn";
import { giveXp, setLevel } from "./progression";

type DevResult = { readonly ok: true; readonly events: GameEvent[] } | RejectedCommand;

function cellFailure(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  point: Point,
  ignore?: number,
): RejectReason | undefined {
  if (!isInBounds(state.location, point)) {
    return "command.outsideMap";
  }
  if (!tileAt(content, state.location, point)?.passable) {
    return "command.blockedTile";
  }
  const occupant = spatial.actorAt(point);
  if (occupant !== undefined && occupant !== ignore) {
    return "command.occupied";
  }
}

export function executeDev(
  state: GameView,
  content: ContentRegistry,
  spatial: SpatialIndex,
  player: Actor,
  command: Exclude<
    DevCommand,
    | DevWorldCommand
    | DevDialogCommand
    | DevTerminalCommand
    | DevHackCommand
    | { type: "dev.setTime" | "dev.skipTime" | "dev.revealSites" | "dev.encounter" }
  >,
  trace?: Trace,
): DevResult {
  const at = state.core.time;
  switch (command.type) {
    case "dev.quest": {
      const { effect } = command;
      if (
        !validQuest(content, effect.quest) ||
        (effect.type === "setQuestStage" &&
          !validQuestStage(content, effect.quest, effect.stage)) ||
        (effect.type === "finishQuest" && effect.status !== "done" && effect.status !== "failed")
      ) {
        return { ok: false, reason: "command.noQuest" };
      }
      return {
        ok: true,
        events: runEffects([effect], {
          state,
          content,
          spatial,
          subject: player,
          rng: new Rng(state.core.rng),
          trace,
        }),
      };
    }
    case "dev.party": {
      return changeParty(
        state,
        content,
        player,
        state.location.entities[command.target],
        command.join,
      );
    }
    case "dev.memo": {
      if (command.open) {
        state.core.memo = Object.fromEntries(
          (content.memo ?? []).map(({ id }) => [id, state.core.memo?.[id] ?? ("opened" as const)]),
        );
      } else {
        delete state.core.memo;
      }
      return { ok: true, events: [] };
    }
    case "dev.money": {
      const currency = content.trade?.currency;
      if (!currency) {
        return { ok: false, reason: "command.noTrade" };
      }
      if (!Number.isSafeInteger(command.count) || command.count < 0) {
        return { ok: false, reason: "command.invalidCount" };
      }
      const old = player.inventory?.items.find(({ templateId }) => templateId === currency);
      if (command.count > 0 && !old && !Number.isSafeInteger(state.core.nextId + 1)) {
        return { ok: false, reason: "command.idExhausted" };
      }
      const items = (player.inventory ??= { items: [] }).items.filter(
        ({ templateId }) => templateId !== currency,
      );
      if (command.count > 0) {
        items.push({
          id: old?.id ?? state.core.nextId++,
          templateId: currency,
          count: command.count,
        });
      }
      player.inventory = { items };
      return { ok: true, events: [] };
    }
    case "dev.restock": {
      const npc = state.location.entities[command.target];
      if (!npc?.actor || !merchantTemplate(content, npc)) {
        return { ok: false, reason: "command.noTrade" };
      }
      return { ok: true, events: restock(state, content, npc, true) };
    }
    case "dev.reputation": {
      if (
        !isKnownFaction(content, command.faction) ||
        !Number.isSafeInteger(command.value) ||
        command.value < MIN_REPUTATION ||
        command.value > MAX_REPUTATION
      ) {
        return { ok: false, reason: "command.invalidReputation" };
      }
      return { ok: true, events: setReputation(state.core, command.faction, command.value) };
    }
    case "dev.noteCodes": {
      const { location, core } = state;
      for (const [cell, { codeLock }] of Object.entries(location.doors ?? {})) {
        if (codeLock) {
          const place = command.places && lockPlace(content, location, Number(cell), codeLock);
          noteCodes(core, location.id, {
            code: { kind: "code", key: codeLock.codeKey, ...(place && { place }) },
          });
        }
      }
      return { ok: true, events: [] };
    }
    case "dev.power": {
      const { location, core } = state;
      const main =
        command.circuit === "main" &&
        location.facility &&
        core.world?.facilities?.[location.facility.id];
      if (!main && !Object.hasOwn(location.power ?? {}, command.circuit)) {
        return { ok: false, reason: "command.noPower" };
      }
      return {
        ok: true,
        events: runEffects([{ type: "setPower", circuit: command.circuit, on: command.on }], {
          state,
          content,
          spatial,
          subject: player,
          rng: new Rng(state.core.rng),
          trace,
        }),
      };
    }
    case "dev.setFlag": {
      if (!isScriptKey(command.key) || !isFlagValue(command.value)) {
        return { ok: false, reason: "command.invalidFlag" };
      }
      return {
        ok: true,
        events: runEffects([{ type: "setFlag", key: command.key, value: command.value }], {
          state,
          content,
          spatial,
          subject: player,
          rng: new Rng(state.core.rng),
          trace,
        }),
      };
    }
    case "dev.trigger": {
      const trigger = state.location.triggers?.find(({ id }) => id === command.trigger);
      if (!trigger) {
        return { ok: false, reason: "command.unknownTrigger" };
      }
      return {
        ok: true,
        events: runTrigger(trigger, {
          state,
          content,
          spatial,
          subject: player,
          rng: new Rng(state.core.rng),
          trace,
        }),
      };
    }
    case "dev.giveXp": {
      if (!player.progression || !content.progression) {
        return { ok: false, reason: "command.noProgression" };
      }
      if (!Number.isSafeInteger(command.amount) || command.amount < 1) {
        return { ok: false, reason: "command.invalidExperience" };
      }
      return { ok: true, events: giveXp(content, player, at, command.amount) };
    }
    case "dev.setLevel": {
      return setLevel(content, player, at, command.level);
    }
    case "dev.setStat": {
      if (!Number.isSafeInteger(command.value) || command.value < 0 || command.value > 99) {
        return { ok: false, reason: "command.invalidStat" };
      }
      player.stats = { ...player.stats, [command.attribute]: command.value };
      syncVitals(content, player);
      return { ok: true, events: [] };
    }
    case "dev.bleed":
    case "dev.effect": {
      if (
        command.type === "dev.effect" &&
        (!content.effects?.[command.effectId] ||
          content.effects[command.effectId]?.wound ||
          content.effects[command.effectId]?.need)
      ) {
        return { ok: false, reason: "command.unknownEffect" };
      }
      const duration = command.duration;
      if (
        at === Number.MAX_SAFE_INTEGER ||
        (duration !== undefined && (!Number.isSafeInteger(duration) || duration < 1))
      ) {
        return { ok: false, reason: "command.invalidTime" };
      }
      if (!player.position) {
        return { ok: false, reason: "command.noPosition" };
      }
      if (command.type === "dev.bleed") {
        if (!creatureTemplate(content, player.templateId)?.blood) {
          return { ok: false, reason: "command.unknownEffect" };
        }
        startBleeding(player, at, command.duration);
        return { ok: true, events: [] };
      }
      return {
        ok: true,
        events: applyEffect(state, content, player, command.effectId, { duration }),
      };
    }
    case "dev.wound": {
      const target = state.location.entities[command.target];
      if (!target?.actor || !target.position || !target.health) {
        return { ok: false, reason: "command.noTarget" };
      }
      const zone = bodyZones(content, target).find(({ id }) => id === command.zone);
      if (!zone?.injury) {
        return { ok: false, reason: "command.invalidZone" };
      }
      return {
        ok: true,
        events: inflictWound(state, content, target as Actor, zone, command.severity),
      };
    }
    case "dev.healWounds": {
      const removed = player.effects?.filter(({ wound }) => !!wound) ?? [];
      if (removed.length) {
        player.effects = player.effects?.filter(({ wound }) => !wound);
      }
      if (player.combat) {
        delete player.combat.staggered;
      }
      delete player.bleeding;
      return {
        ok: true,
        events: player.position
          ? removed.map(({ effectId, stacks }) => ({
              type: "effectExpired",
              actor: player.id,
              at,
              subject: combatant(player, player.position!),
              effectId,
              stacks,
            }))
          : [],
      };
    }
    case "dev.removeEffect": {
      const { effectId } = command;
      if (
        effectId !== "all" &&
        effectId !== "bleed" &&
        (!content.effects?.[effectId] || content.effects[effectId]?.need)
      ) {
        return { ok: false, reason: "command.unknownEffect" };
      }
      if (effectId === "all" || effectId === "bleed") {
        delete player.bleeding;
      }
      if (player.effects && effectId !== "bleed") {
        player.effects = player.effects.filter(
          (effect) =>
            content.effects?.[effect.effectId]?.need ||
            (effectId !== "all" && effect.effectId !== effectId),
        );
        syncVitals(content, player);
      }
      return { ok: true, events: [] };
    }
    case "dev.setPsi": {
      if (!player.psi) {
        return { ok: false, reason: "command.noPsi" };
      }
      const maximum = psiMaximum(effectiveStats(content, player).intelligence);
      if (!Number.isSafeInteger(command.points) || command.points < 0 || command.points > maximum) {
        return { ok: false, reason: "command.invalidPsi" };
      }
      player.psi.points = command.points;
      player.psi.recovery = 0;
      delete player.psi.recoveryFraction;
      return { ok: true, events: [] };
    }
    case "dev.setNeed": {
      if (!player.needs || !content.needs) {
        return { ok: false, reason: "command.noNeeds" };
      }
      if (!Number.isSafeInteger(command.percent) || command.percent < 0 || command.percent > 100) {
        return { ok: false, reason: "command.invalidNeed" };
      }
      player.needs[command.gauge] = Math.round(
        (content.needs[command.gauge].maximum * command.percent) / 100,
      );
      return { ok: true, events: updateNeedEffects(state, content, player) };
    }
    case "dev.give": {
      const template = content.items?.[command.templateId];
      if (!template) {
        return { ok: false, reason: "command.unknownItem" };
      }
      if (!Number.isSafeInteger(command.count) || command.count < 1) {
        return { ok: false, reason: "command.invalidCount" };
      }
      if (
        inventoryWeight(content, player) + template.weight * command.count >
        carryingCapacity(content, player)
      ) {
        return { ok: false, reason: "command.tooHeavy" };
      }
      if (!Number.isSafeInteger(state.core.nextId + itemsNeeded(content, command))) {
        return { ok: false, reason: "command.idExhausted" };
      }
      addStack(
        content,
        (player.inventory ??= { items: [] }).items,
        command,
        () => state.core.nextId++,
      );
      return { ok: true, events: [] };
    }
    case "dev.teleport": {
      const from = player.position;
      if (!from) {
        return { ok: false, reason: "command.noPosition" };
      }
      const reason = cellFailure(state, content, spatial, command.to, player.id);
      if (reason) {
        return { ok: false, reason };
      }
      if (player.combat) {
        delete player.combat.aim;
        delete player.combat.preparation;
      }
      const to = { ...command.to };
      player.position = to;
      spatial.move(player.id, from, to);
      return {
        ok: true,
        events: [{ type: "actorMoved", actor: player.id, at, from: { ...from }, to: { ...to } }],
      };
    }
    case "dev.spawn": {
      return spawnActor(state, content, spatial, command.templateId, command.at);
    }
    case "dev.setHealth": {
      const target = state.location.entities[command.target];
      if (!target?.actor || !target.health || !target.position) {
        return { ok: false, reason: "command.noTarget" };
      }
      const maximum = maximumHealth(content, target) ?? target.health.hp;
      if (!Number.isSafeInteger(command.hp) || command.hp < 0 || command.hp > maximum) {
        return { ok: false, reason: "command.invalidHealth" };
      }
      if (command.hp === 0) {
        return {
          ok: true,
          events: removeActor(
            state,
            content,
            spatial,
            combatant(target, target.position),
            new Rng(state.core.rng),
          ),
        };
      }
      target.health.hp = command.hp;
      if (command.hp === maximum) {
        delete target.bleeding;
      }
      return { ok: true, events: [] };
    }
    case "dev.killGroup": {
      const events: GameEvent[] = [];
      const rng = new Rng(state.core.rng);
      for (const target of Object.values(state.location.entities)) {
        if (
          target.id !== player.id &&
          target.actor &&
          target.position &&
          (command.scope === "all" ||
            areHostile(content, target, player, state.core, state.location.entities))
        ) {
          events.push(
            ...removeActor(state, content, spatial, combatant(target, target.position), rng),
          );
        }
      }
      return { ok: true, events };
    }
    case "dev.advanceTime": {
      const nextActAt = at + command.ticks;
      if (
        !Number.isSafeInteger(command.ticks) ||
        command.ticks < 1 ||
        !Number.isSafeInteger(nextActAt)
      ) {
        return { ok: false, reason: "command.invalidTime" };
      }
      player.actor.nextActAt = nextActAt;
      return { ok: true, events: [] };
    }
    case "dev.setInvulnerable": {
      player.invulnerable = command.enabled;
      return { ok: true, events: [] };
    }
    case "dev.fullbright": {
      if (command.enabled) {
        state.core.fullbright = true;
      } else {
        delete state.core.fullbright;
      }
      return { ok: true, events: [] };
    }
    case "dev.reveal": {
      state.location.explored.fill(1);
      state.location.rememberedTiles = state.location.tiles.slice();
      return { ok: true, events: [] };
    }
    case "dev.noise": {
      if (
        !player.position ||
        !Number.isInteger(command.loudness) ||
        command.loudness < 1 ||
        command.loudness > MAX_NOISE
      ) {
        return { ok: false, reason: "command.invalidNoise" };
      }
      return {
        ok: true,
        events: [
          {
            type: "noiseEmitted",
            at,
            actor: player.id,
            position: { ...player.position },
            kind: "shout",
            loudness: command.loudness,
          },
        ],
      };
    }
    case "dev.boom": {
      const { position, radius, damage } = command;
      const blast = { radius, damage, terrainDamage: damage, force: damage, edgePercent: 75 };
      if (!isInBounds(state.location, position) || !validBlast(blast)) {
        return { ok: false, reason: "command.invalidBlast" };
      }
      return {
        ok: true,
        events: [
          { type: "blastTriggered", actor: player.id, at, position: { ...position }, blast },
        ],
      };
    }
  }
}
