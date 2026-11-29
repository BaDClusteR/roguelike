import type { Translator } from "../i18n";
import type { DevCommand } from "../sim/commands/command";
import { DIRECTIONS, step } from "../sim/core/geometry";
import type { Point } from "../sim/core/geometry";
import type { EntityId } from "../sim/core/ids";
import { TICKS_PER_SECOND } from "../sim/core/time";
import type { Game } from "../sim/game";
import { tileAt } from "../sim/rules/terrain";
import { isItemTemplateId } from "../sim/state/items";
import type { ContentRegistry } from "../sim/templates";
import { creatureTemplate } from "../sim/templates";
import type { TraceChannel } from "../sim/core/diagnostics";
import { traceChannels } from "./diagnostics";
import { isTemplateId } from "./replay";

export class ConsoleError extends Error {
  constructor(readonly key: string) {
    super(key);
  }
}

export function parseCommand(line: string): string[] {
  const tokens: string[] = [];
  let token = "";
  let started = false;
  let quote: string | undefined;
  let escaped = false;

  for (const char of line) {
    if (escaped) {
      token += char;
      escaped = false;
    } else if (char === "\\") {
      started = true;
      escaped = true;
    } else if (quote) {
      if (char === quote) {
        quote = undefined;
      } else {
        token += char;
      }
    } else if (char === '"' || char === "'") {
      started = true;
      quote = char;
    } else if (/\s/u.test(char)) {
      if (started) {
        tokens.push(token);
        token = "";
        started = false;
      }
    } else {
      token += char;
      started = true;
    }
  }
  if (quote || escaped) {
    throw new ConsoleError("dev.error.incompleteQuote");
  }
  if (started) {
    tokens.push(token);
  }
  return tokens;
}

function integer(value: string | undefined): number {
  if (value === undefined || !/^[+-]?\d+$/u.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new ConsoleError("dev.error.integer");
  }
  return Number(value);
}

function duration(value: string | undefined): number {
  const match = /^\+(\d+)([tsm]?)$/u.exec(value ?? "");
  if (!match) {
    throw new ConsoleError("dev.error.duration");
  }
  const multiplier =
    match[2] === "m" ? 60 * TICKS_PER_SECOND : match[2] === "s" ? TICKS_PER_SECOND : 1;
  const ticks = integer(match[1]) * multiplier;
  if (ticks < 1 || !Number.isSafeInteger(ticks)) {
    throw new ConsoleError("dev.error.duration");
  }
  return ticks;
}

interface CommandContext {
  readonly text: Translator;
  readonly content: ContentRegistry;
  readonly activeGame: () => Game | undefined;
  readonly actorUnderPointer: () => EntityId | undefined;
  readonly execute: (game: Game, command: DevCommand) => void;
  readonly output: (line: string) => void;
  readonly clear: () => void;
  readonly setChannel: (channel: TraceChannel, active: boolean) => void;
  readonly replaySave: () => void;
  readonly replayLoad: () => Promise<boolean>;
}

interface Entry {
  readonly usage: string;
  readonly min: number;
  readonly max?: number;
  readonly run: (args: readonly string[]) => void | Promise<void>;
}

export function createConsoleCommands(context: CommandContext) {
  const { text } = context;
  function active(): Game {
    const game = context.activeGame();
    if (!game) {
      throw new ConsoleError("dev.error.noGame");
    }
    return game;
  }

  function defaultSpawn(game: Game): Point {
    const position = game.state.location.entities[game.state.core.playerId]?.position;
    if (position) {
      const adjacent = DIRECTIONS.map((direction) => step(position, direction)).find(
        (point) =>
          game.actorAt(point) === undefined &&
          tileAt(context.content, game.state.location, point)?.passable,
      );
      if (adjacent) {
        return adjacent;
      }
    }
    throw new ConsoleError("dev.error.noSpawnCell");
  }

  const entries: Record<string, Entry> = {
    help: {
      usage: "help",
      min: 0,
      run() {
        for (const [name, entry] of Object.entries(entries)) {
          context.output(`${entry.usage} · ${text.t(`dev.help.${name}`)}`);
        }
      },
    },
    tp: {
      usage: "tp x y",
      min: 2,
      run(args) {
        const to = { x: integer(args[0]), y: integer(args[1]) };
        const game = active();
        context.execute(game, { type: "dev.teleport", actor: game.state.core.playerId, to });
        context.output(text.t("dev.result.teleport", to));
      },
    },
    god: {
      usage: "god",
      min: 0,
      run() {
        const game = active();
        const actor = game.state.core.playerId;
        const enabled = !game.state.location.entities[actor]?.invulnerable;
        context.execute(game, { type: "dev.setInvulnerable", actor, enabled });
        context.output(text.t(enabled ? "dev.result.godOn" : "dev.result.godOff"));
      },
    },
    heal: {
      usage: "heal",
      min: 0,
      run() {
        const game = active();
        const actor = game.state.core.playerId;
        const hp = creatureTemplate(
          context.content,
          game.state.location.entities[actor]?.templateId,
        )?.maxHp;
        if (hp === undefined) {
          throw new ConsoleError("command.noTarget");
        }
        context.execute(game, { type: "dev.setHealth", actor, target: actor, hp });
        context.output(text.t("dev.result.heal", { hp }));
      },
    },
    kill: {
      usage: "kill [id]",
      min: 0,
      max: 1,
      run(args) {
        const game = active();
        const target = args.length ? integer(args[0]) : context.actorUnderPointer();
        if (target === undefined || target < 1) {
          throw new ConsoleError("command.noTarget");
        }
        context.execute(game, {
          type: "dev.setHealth",
          actor: game.state.core.playerId,
          target,
          hp: 0,
        });
        context.output(text.t("dev.result.kill", { id: target }));
      },
    },
    spawn: {
      usage: "spawn template [x y]",
      min: 1,
      max: 3,
      run(args) {
        if (args.length === 2) {
          throw new ConsoleError("dev.error.usage");
        }
        const game = active();
        const name = args[0] ?? "";
        const templateId = name.includes(".") ? name : `creature.${name}`;
        if (!isTemplateId(templateId) || !creatureTemplate(context.content, templateId)) {
          throw new ConsoleError("command.unknownTemplate");
        }
        const at =
          args.length === 3 ? { x: integer(args[1]), y: integer(args[2]) } : defaultSpawn(game);
        const id = game.state.core.nextId;
        context.execute(game, {
          type: "dev.spawn",
          actor: game.state.core.playerId,
          templateId,
          at,
        });
        context.output(text.t("dev.result.spawn", { id, template: templateId, ...at }));
      },
    },
    reveal: {
      usage: "reveal",
      min: 0,
      run() {
        const game = active();
        context.execute(game, { type: "dev.reveal", actor: game.state.core.playerId });
        context.output(text.t("dev.result.reveal"));
      },
    },
    give: {
      usage: "give template [count]",
      min: 1,
      max: 2,
      run(args) {
        const game = active();
        const name = args[0] ?? "";
        const templateId = name.includes(".") ? name : `item.${name}`;
        const template = isItemTemplateId(templateId) && context.content.items?.[templateId];
        if (!template) {
          throw new ConsoleError("command.unknownItem");
        }
        const count = args.length === 2 ? integer(args[1]) : 1;
        context.execute(game, {
          type: "dev.give",
          actor: game.state.core.playerId,
          templateId: template.id,
          count,
        });
        context.output(text.t("dev.result.give", { name: template.nameKey, count }));
      },
    },
    time: {
      usage: "time +N[t|s|m]",
      min: 1,
      run(args) {
        const ticks = duration(args[0]);
        const game = active();
        const before = game.state.core.time;
        context.execute(game, { type: "dev.advanceTime", actor: game.state.core.playerId, ticks });
        context.output(text.t("dev.result.time", { ticks: game.state.core.time - before }));
      },
    },
    seed: {
      usage: "seed",
      min: 0,
      run() {
        context.output(text.t("dev.result.seed", { seed: active().state.core.meta.worldSeed }));
      },
    },
    log: {
      usage: "log ai|combat on|off",
      min: 2,
      run(args) {
        const channel = traceChannels.find((value) => value === args[0]);
        if (!channel || (args[1] !== "on" && args[1] !== "off")) {
          throw new ConsoleError("dev.error.usage");
        }
        const enabled = args[1] === "on";
        context.setChannel(channel, enabled);
        context.output(text.t(enabled ? "dev.result.logOn" : "dev.result.logOff", { channel }));
      },
    },
    clear: { usage: "clear", min: 0, run: context.clear },
    replay: {
      usage: "replay save|load",
      min: 1,
      async run(args) {
        if (args[0] === "save") {
          context.replaySave();
          context.output(text.t("dev.result.replaySaved"));
        } else if (args[0] === "load") {
          const loaded = await context.replayLoad();
          context.output(text.t(loaded ? "dev.result.replayLoaded" : "dev.result.replayCancelled"));
        } else {
          throw new ConsoleError("dev.error.usage");
        }
      },
    },
  };

  return {
    names: Object.keys(entries).sort(),
    async run(line: string): Promise<void> {
      let usage = "";
      try {
        const [name, ...args] = parseCommand(line);
        if (!name) {
          return;
        }
        const entry = Object.hasOwn(entries, name) ? entries[name] : undefined;
        if (!entry) {
          context.output(text.t("dev.error.unknown", { name }));
          return;
        }
        usage = entry.usage;
        if (args.length < entry.min || args.length > (entry.max ?? entry.min)) {
          throw new ConsoleError("dev.error.usage");
        }
        await entry.run(args);
      } catch (error) {
        const message =
          error instanceof ConsoleError ? text.t(error.key, { usage }) : text.t("dev.error.failed");
        context.output(message);
      }
    },
  };
}
