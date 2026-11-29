import type { Command } from "../sim/commands/command";
import type { Direction, Point } from "../sim/core/geometry";
import { DIRECTIONS } from "../sim/core/geometry";
import type { TemplateId } from "../sim/core/ids";
import type { Game } from "../sim/game";
import type { Replay } from "../sim/replay";
import { isEquipSlot, isItemTemplateId } from "../sim/state/items";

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
    case "fire": {
      const target =
        isInt(value.target) && value.target > 0 ? value.target : readPoint(value.target);
      if (target !== undefined) {
        return { type, actor, target };
      }
      break;
    }
    case "pickUp": {
      if (isInt(value.item) && value.item > 0) {
        return { type, actor, item: value.item };
      }
      break;
    }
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
    case "attack": {
      if (isInt(value.target) && value.target > 0) {
        return { type, actor, target: value.target };
      }
      break;
    }
    case "wait":
    case "reload":
    case "dev.reveal": {
      return { type, actor };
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
    execute(command) {
      const snapshot = structuredClone(command);
      const result = base.execute(snapshot);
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
