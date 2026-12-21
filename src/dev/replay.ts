import type { QuestId } from "../sim/quests/types";
import type { Command } from "../sim/commands/command";
import type { Direction, Point } from "../sim/core/geometry";
import { DIRECTIONS } from "../sim/core/geometry";
import type { TemplateId } from "../sim/core/ids";
import type { Game } from "../sim/game";
import { isFlagValue, isScriptKey } from "../sim/script/types";
import type { Replay } from "../sim/replay";
import { isEffectId, isPsiAbilityId } from "../sim/state/effects";
import { isEquipSlot, isItemTemplateId } from "../sim/state/items";
import { isAttribute } from "../sim/state/progression";
import { radioBands } from "../sim/rules/radio";
import { MAX_NOISE } from "../sim/rules/noise";
import { MAX_BLAST_RADIUS } from "../sim/rules/blast";

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function readPoint(value: unknown): Point | undefined {
  if (isRecord(value) && isInt(value.x) && isInt(value.y)) {
    return { x: value.x, y: value.y };
  }
}

export function isTemplateId(value: unknown): value is TemplateId {
  return typeof value === "string" && /^[^.\s]+\.[^.\s].*$/u.test(value) && !/\s/u.test(value);
}

function isDirection(value: unknown): value is Direction {
  return DIRECTIONS.some((direction) => direction === value);
}

function readCommand(value: unknown): Command | undefined {
  if (!isRecord(value) || !isInt(value.actor) || value.actor < 1) {
    return;
  }
  const { actor, type } = value;
  switch (type) {
    case "readMemo": {
      if (isScriptKey(value.topic)) {
        return { type, actor, topic: value.topic };
      }
      break;
    }
    case "finishChat": {
      if (isScriptKey(value.chat)) {
        return { type, actor, chat: value.chat };
      }
      break;
    }
    case "dev.memo": {
      if (typeof value.open === "boolean") {
        return { type, actor, open: value.open };
      }
      break;
    }
    case "inspectLock": {
      const target = readPoint(value.target);
      if (target) {
        return { type, actor, target };
      }
      break;
    }
    case "startTester": {
      if (isInt(value.item) && value.item > 0) {
        return { type, actor, item: value.item };
      }
      break;
    }
    case "callWalkie": {
      if (isInt(value.item) && value.item > 0) {
        return { type, actor, item: value.item };
      }
      break;
    }
    case "tuneRadio": {
      const band = radioBands.find((id) => id === value.band);
      if (band && isInt(value.item) && value.item > 0 && isInt(value.step)) {
        return { type, actor, item: value.item, band, step: value.step };
      }
      break;
    }
    case "readQuest": {
      if (isScriptKey(value.quest) && value.quest.startsWith("quest.")) {
        return { type, actor, quest: value.quest as QuestId };
      }
      break;
    }
    case "dev.quest": {
      const effect = value.effect;
      if (isRecord(effect) && isScriptKey(effect.quest) && effect.quest.startsWith("quest.")) {
        const quest = effect.quest as QuestId;
        if (effect.type === "startQuest") {
          return { type, actor, effect: { type: effect.type, quest } };
        }
        if (effect.type === "setQuestStage" && isScriptKey(effect.stage)) {
          return { type, actor, effect: { type: effect.type, quest, stage: effect.stage } };
        }
        if (
          effect.type === "finishQuest" &&
          (effect.status === "done" || effect.status === "failed")
        ) {
          return { type, actor, effect: { type: effect.type, quest, status: effect.status } };
        }
      }
      break;
    }
    case "tradeCommit":
    case "transferItems": {
      const readLines = (input: unknown) => {
        if (!Array.isArray(input)) {
          return;
        }
        const lines = [];
        for (const line of input as unknown[]) {
          if (
            !isRecord(line) ||
            !isInt(line.item) ||
            line.item < 1 ||
            !isInt(line.count) ||
            line.count < 1
          ) {
            return;
          }
          lines.push({ item: line.item, count: line.count });
        }
        return lines;
      };
      const buy = readLines(value.buy);
      const sell = readLines(value.sell);
      const target = value.target;
      if (buy && sell && type === "transferItems" && isInt(target) && target > 0) {
        return { type, actor, target, buy, sell };
      }
      if (buy && sell && type === "tradeCommit") {
        return { type, actor, buy, sell };
      }
      break;
    }
    case "dev.money": {
      if (isInt(value.count) && value.count >= 0) {
        return { type, actor, count: value.count };
      }
      break;
    }
    case "dev.party": {
      if (isInt(value.target) && value.target > 0 && typeof value.join === "boolean") {
        return { type, actor, target: value.target, join: value.join };
      }
      break;
    }
    case "swap":
    case "dev.restock":
    case "talk": {
      if (isInt(value.target) && value.target > 0) {
        return { type, actor, target: value.target };
      }
      break;
    }
    case "dialogChoose": {
      if (isScriptKey(value.node) && isScriptKey(value.choice)) {
        return { type, actor, node: value.node, choice: value.choice };
      }
      break;
    }
    case "terminalPassword": {
      if (typeof value.password === "string" && value.password.length <= 256) {
        return { type, actor, password: value.password };
      }
      break;
    }
    case "terminalReadMail": {
      if (isScriptKey(value.mail)) {
        return { type, actor, mail: value.mail };
      }
      break;
    }
    case "terminalAction": {
      if (
        isScriptKey(value.action) &&
        (value.confirmed === undefined || value.confirmed === true)
      ) {
        return {
          type,
          actor,
          action: value.action,
          ...(value.confirmed ? { confirmed: true } : {}),
        };
      }
      break;
    }
    case "dev.terminal": {
      if (isScriptKey(value.terminal) && value.terminal.startsWith("terminal.")) {
        return { type, actor, terminal: value.terminal as `terminal.${string}` };
      }
      break;
    }
    case "hackStart":
    case "hackShot":
    case "dev.hackWin":
    case "keypadSubmit":
      return { type, actor };
    case "keypadPress": {
      if (isInt(value.digit) && value.digit >= 0 && value.digit <= 9) {
        return { type, actor, digit: value.digit };
      }
      break;
    }
    case "keypadClear": {
      if (value.backspace === undefined || value.backspace === true) {
        return { type, actor, ...(value.backspace ? { backspace: true } : {}) };
      }
      break;
    }
    case "hackTurn": {
      if (isInt(value.block) && (value.delta === 1 || value.delta === -1)) {
        return { type, actor, block: value.block, delta: value.delta };
      }
      break;
    }
    case "hackGuess": {
      if (typeof value.guess === "string") {
        return { type, actor, guess: value.guess };
      }
      break;
    }
    case "hackUseProgram": {
      if (isScriptKey(value.program) && isInt(value.block)) {
        return { type, actor, program: value.program, block: value.block };
      }
      break;
    }
    case "dev.setTime": {
      if (isInt(value.minute) && value.minute >= 0 && value.minute < 24 * 60) {
        return { type, actor, minute: value.minute };
      }
      break;
    }
    case "dev.dialog": {
      if (
        typeof value.dialog === "string" &&
        value.dialog.startsWith("dialog.") &&
        isScriptKey(value.dialog)
      ) {
        return { type, actor, dialog: value.dialog as `dialog.${string}` };
      }
      break;
    }
    case "dev.reputation": {
      if (
        typeof value.faction === "string" &&
        value.faction.startsWith("faction.") &&
        isScriptKey(value.faction) &&
        isInt(value.value)
      ) {
        return { type, actor, faction: value.faction as `faction.${string}`, value: value.value };
      }
      break;
    }
    case "endInteraction":
    case "travel":
    case "releaseAttack":
    case "dev.revealSites":
    case "dev.encounter":
    case "dev.regen": {
      return { type, actor };
    }
    case "dev.goto": {
      if (typeof value.location === "string" && value.location.length > 0) {
        return { type, actor, location: value.location };
      }
      break;
    }
    case "interact": {
      const target =
        readPoint(value.target) ??
        (isInt(value.target) && value.target > 0 ? value.target : undefined);
      if (target !== undefined) {
        return { type, actor, target };
      }
      break;
    }
    case "dev.noteCodes": {
      if (typeof value.places === "boolean") {
        return { type, actor, places: value.places };
      }
      break;
    }
    case "dev.power": {
      if (isScriptKey(value.circuit) && typeof value.on === "boolean") {
        return { type, actor, circuit: value.circuit, on: value.on };
      }
      break;
    }
    case "dev.setFlag": {
      if (isScriptKey(value.key) && isFlagValue(value.value)) {
        return { type, actor, key: value.key, value: value.value };
      }
      break;
    }
    case "dev.trigger": {
      if (isScriptKey(value.trigger)) {
        return { type, actor, trigger: value.trigger };
      }
      break;
    }
    case "openDoor": {
      const target = readPoint(value.target);
      const { badge, copy } = value;
      if (
        target &&
        (badge === undefined || (isInt(badge) && badge > 0)) &&
        (copy === undefined || (badge !== undefined && isInt(copy) && copy >= 0))
      ) {
        return {
          type,
          actor,
          target,
          ...(badge !== undefined && { badge }),
          ...(copy !== undefined && { copy }),
        };
      }
      break;
    }
    case "forceDoor":
    case "prepareAttack":
    case "closeDoor": {
      const target = readPoint(value.target);
      if (target) {
        return { type, actor, target };
      }
      break;
    }
    case "spendSkillPoint": {
      if (isAttribute(value.attribute)) {
        return { type, actor, attribute: value.attribute };
      }
      break;
    }
    case "dev.giveXp": {
      if (isInt(value.amount) && value.amount > 0) {
        return { type, actor, amount: value.amount };
      }
      break;
    }
    case "dev.setLevel": {
      if (isInt(value.level) && value.level > 0) {
        return { type, actor, level: value.level };
      }
      break;
    }
    case "dev.setStat": {
      const { attribute, value: points } = value;
      if (isAttribute(attribute) && isInt(points) && points >= 0 && points <= 99) {
        return { type, actor, attribute, value: points };
      }
      break;
    }
    case "copyBadges": {
      const { item, badge } = value;
      if (isInt(item) && item > 0 && (badge === undefined || (isInt(badge) && badge > 0))) {
        return { type, actor, item, ...(badge === undefined ? {} : { badge }) };
      }
      break;
    }
    case "use": {
      if (isInt(value.item) && value.item > 0) {
        return { type, actor, item: value.item };
      }
      break;
    }
    case "unload": {
      if (value.item === undefined) {
        return { type, actor };
      }
      if (isInt(value.item) && value.item > 0) {
        return { type, actor, item: value.item };
      }
      break;
    }
    case "usePsi": {
      if (!isPsiAbilityId(value.ability)) {
        break;
      }
      if (value.target === undefined) {
        return { type, actor, ability: value.ability };
      }
      const target =
        isInt(value.target) && value.target > 0 ? value.target : readPoint(value.target);
      if (target !== undefined) {
        return { type, actor, ability: value.ability, target };
      }
      break;
    }
    case "dev.effect": {
      const { effectId, duration } = value;
      if (isEffectId(effectId)) {
        if (duration === undefined) {
          return { type, actor, effectId };
        }
        if (isInt(duration) && duration > 0) {
          return { type, actor, effectId, duration };
        }
      }
      break;
    }
    case "dev.bleed": {
      if (isInt(value.duration) && value.duration > 0) {
        return { type, actor, duration: value.duration };
      }
      break;
    }
    case "dev.removeEffect": {
      const { effectId } = value;
      if (isEffectId(effectId) || effectId === "all" || effectId === "bleed") {
        return { type, actor, effectId };
      }
      break;
    }
    case "dev.setPsi": {
      if (isInt(value.points) && value.points >= 0) {
        return { type, actor, points: value.points };
      }
      break;
    }
    case "fire": {
      const target =
        isInt(value.target) && value.target > 0 ? value.target : readPoint(value.target);
      const { zone } = value;
      if (
        target !== undefined &&
        (zone === undefined || (typeof zone === "string" && zone.length > 0))
      ) {
        return { type, actor, target, ...(zone === undefined ? {} : { zone }) };
      }
      break;
    }
    case "pickUp":
    case "drop": {
      if (isInt(value.item) && value.item > 0) {
        const { count } = value;
        if (count === undefined) {
          return { type, actor, item: value.item };
        }
        if (isInt(count) && count > 0) {
          return { type, actor, item: value.item, count };
        }
      }
      break;
    }
    case "equip": {
      if (isInt(value.item) && value.item > 0 && isEquipSlot(value.slot)) {
        return { type, actor, item: value.item, slot: value.slot };
      }
      break;
    }
    case "unequip": {
      if (isEquipSlot(value.slot)) {
        return { type, actor, slot: value.slot };
      }
      break;
    }
    case "dev.give": {
      if (isItemTemplateId(value.templateId) && isInt(value.count) && value.count > 0) {
        return { type, actor, templateId: value.templateId, count: value.count };
      }
      break;
    }
    case "move": {
      if (isDirection(value.direction) && (value.intent === undefined || value.intent === "flee")) {
        const base = { type, actor, direction: value.direction } as const;
        return value.intent === "flee" ? { ...base, intent: value.intent } : base;
      }
      break;
    }
    case "aim":
    case "attack": {
      if (isInt(value.target) && value.target > 0) {
        if (type === "aim" || value.zone === undefined) {
          return { type, actor, target: value.target };
        }
        if (typeof value.zone === "string" && value.zone.length > 0) {
          return { type, actor, target: value.target, zone: value.zone };
        }
      }
      if (type === "attack" && value.zone === undefined) {
        const target = readPoint(value.target);
        if (target) {
          return { type, actor, target };
        }
      }
      break;
    }
    case "shout": {
      if (value.alarm === undefined || value.alarm === true) {
        return value.alarm ? { type, actor, alarm: true } : { type, actor };
      }
      break;
    }
    case "dev.noise": {
      if (isInt(value.loudness) && value.loudness >= 1 && value.loudness <= MAX_NOISE) {
        return { type, actor, loudness: value.loudness };
      }
      break;
    }
    case "dev.boom": {
      const position = readPoint(value.position);
      if (
        position &&
        isInt(value.radius) &&
        value.radius >= 0 &&
        value.radius <= MAX_BLAST_RADIUS &&
        isInt(value.damage) &&
        value.damage >= 1
      ) {
        return { type, actor, position, radius: value.radius, damage: value.damage };
      }
      break;
    }
    case "wait":
    case "rest":
    case "reload":
    case "dev.healWounds":
    case "dev.reveal": {
      return { type, actor };
    }
    case "dev.wound": {
      const { zone, severity, target } = value;
      if (
        typeof zone === "string" &&
        zone.length > 0 &&
        (severity === "light" || severity === "heavy") &&
        isInt(target) &&
        target > 0
      ) {
        return { type, actor, target, zone, severity };
      }
      break;
    }
    case "dev.teleport": {
      const to = readPoint(value.to);
      if (to) {
        return { type, actor, to };
      }
      break;
    }
    case "dev.spawn": {
      const at = readPoint(value.at);
      if (at && isTemplateId(value.templateId)) {
        return { type, actor, templateId: value.templateId, at };
      }
      break;
    }
    case "dev.setHealth": {
      if (isInt(value.target) && value.target > 0 && isInt(value.hp) && value.hp >= 0) {
        return { type, actor, target: value.target, hp: value.hp };
      }
      break;
    }
    case "dev.killGroup": {
      if (value.scope === "all" || value.scope === "hostile") {
        return { type, actor, scope: value.scope };
      }
      break;
    }
    case "dev.advanceTime": {
      if (isInt(value.ticks) && value.ticks > 0) {
        return { type, actor, ticks: value.ticks };
      }
      break;
    }
    case "dev.setInvulnerable": {
      if (typeof value.enabled === "boolean") {
        return { type, actor, enabled: value.enabled };
      }
      break;
    }
  }
}

export function parseReplay(json: string): Replay | undefined {
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch {
    return;
  }
  if (
    !isRecord(input) ||
    input.version !== 1 ||
    typeof input.seed !== "string" ||
    !Array.isArray(input.commands)
  ) {
    return;
  }
  const commands: Command[] = [];
  for (const entry of input.commands as unknown[]) {
    const command = readCommand(entry);
    if (!command) {
      return;
    }
    commands.push(command);
  }
  return { version: 1, seed: input.seed, commands };
}

export function recordGame(base: Game) {
  const commands: Command[] = [];
  const game: Game = {
    ...base,
    execute(command, observeAction) {
      const snapshot = structuredClone(command);
      const result = base.execute(snapshot, observeAction);
      if (result.ok) {
        commands.push(snapshot);
      }
      return result;
    },
  };
  return {
    game,
    replay: (): Replay => ({
      version: 1,
      seed: game.state.core.meta.worldSeed,
      commands: structuredClone(commands),
    }),
  };
}
