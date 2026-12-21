import type { Translator } from "../i18n";
import type { DevCommand } from "../sim/commands/command";
import { DIRECTIONS, step } from "../sim/core/geometry";
import type { Point } from "../sim/core/geometry";
import type { EntityId } from "../sim/core/ids";
import { createRngState, deriveSeed, Rng } from "../sim/core/rng";
import { TICKS_PER_SECOND } from "../sim/core/time";
import type { GameEvent } from "../sim/events/event";
import type { Game } from "../sim/game";
import type { SaveHeader } from "../sim/save/types";
import { validQuest } from "../sim/script/validate";
import { merchantPrices, merchantTemplate } from "../sim/rules/trade";
import { isKnownFaction, reputation } from "../sim/rules/reputation";
import { isScriptKey } from "../sim/script/types";
import { tileAt } from "../sim/rules/terrain";
import {
  isWeatherKind,
  localWeather,
  WEATHER_OVERRIDE,
  weatherAt,
  weatherRegion,
} from "../sim/world/weather";
import { duelExpectations, hasPerk, maximumHealth } from "../sim/rules/combat";
import { isAttribute } from "../sim/state/progression";
import { isItemTemplateId } from "../sim/state/items";
import { isEffectId } from "../sim/state/effects";
import type { ContentRegistry } from "../sim/templates";
import { creatureTemplate } from "../sim/templates";
import type { TraceChannel } from "../sim/core/diagnostics";
import { traceChannels } from "./diagnostics";
import { isTemplateId } from "./replay";
import { formatGameDate, gameDateLabel } from "../ui/game-time";
import { dayPeriod, scheduledAtTime } from "../sim/world/schedule";
import { nextNpcDuty } from "../sim/world/npc-travel";
import { needGauges, needPercent, needStage } from "../sim/rules/needs";
import { companionsOf } from "../sim/rules/party";
import { generateMaze } from "../sim/world/generators/maze";
import { dungeonPreviews, previewDungeon } from "../sim/world/generators/preview";
import type { DungeonPreview } from "../sim/world/generators/preview";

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

function duration(value: string | undefined, skip = false): number {
  const match = (skip ? /^(\d+)([tsmhd]?)$/u : /^\+(\d+)([tsm]?)$/u).exec(value ?? "");
  if (!match) {
    throw new ConsoleError("dev.error.duration");
  }
  const units = {
    s: TICKS_PER_SECOND,
    m: 60 * TICKS_PER_SECOND,
    h: 3600 * TICKS_PER_SECOND,
    d: 86400 * TICKS_PER_SECOND,
  };
  const unit = match[2];
  const multiplier = unit && Object.hasOwn(units, unit) ? units[unit as keyof typeof units] : 1;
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
  readonly pointUnderPointer?: () => Point | undefined;
  readonly execute: (game: Game, command: DevCommand) => readonly GameEvent[];
  readonly output: (line: string) => void;
  readonly clear: () => void;
  readonly setChannel: (channel: TraceChannel, active: boolean) => void;
  readonly setNoiseOverlay?: (visible: boolean) => void;
  readonly setTacticsOverlay?: (id?: EntityId) => void;
  readonly openDungeonPreview?: (kind: DungeonPreview, seed: string, depth: number) => void;
  readonly openDream?: (kind: "cold" | "warm") => void;
  readonly replaySave: () => void;
  readonly replayLoad: () => Promise<boolean>;
  readonly saves?: {
    readonly save: (game: Game, name: string) => Promise<unknown>;
    readonly load: (id?: string) => Promise<unknown>;
    readonly list: () => Promise<SaveHeader[]>;
  };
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

  function changeParty(tag: string | undefined, join: boolean): void {
    const game = active();
    const target = Object.values(game.state.location.entities).find(
      (entity) => entity.tag === tag && !!tag,
    );
    if (!target) {
      throw new ConsoleError("command.noCompanion");
    }
    context.execute(game, {
      type: "dev.party",
      actor: game.state.core.playerId,
      target: target.id,
      join,
    });
    context.output(text.t(join ? "dev.party.joined" : "dev.party.left", { tag: tag! }));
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

  function merchant(game: Game, id?: string) {
    const { core, location } = game.state;
    const preferred =
      id === undefined
        ? core.interaction?.kind === "trade"
          ? core.interaction.merchantId
          : undefined
        : integer(id);
    const npc =
      preferred === undefined
        ? Object.values(location.entities).find(
            (entity) => entity.actor && merchantTemplate(context.content, entity),
          )
        : location.entities[preferred];
    const template = npc?.actor && merchantTemplate(context.content, npc);
    if (!npc || !template) {
      throw new ConsoleError("command.noTrade");
    }
    return { npc, template };
  }

  const entries: Record<string, Entry> = {
    party: {
      usage: "party",
      min: 0,
      max: 0,
      run() {
        const { state } = active();
        const members = companionsOf(state.location, state.core.playerId);
        if (!members.length) {
          context.output(text.t("dev.party.empty"));
        }
        for (const member of members) {
          context.output(
            text.t("dev.party.member", {
              name:
                creatureTemplate(context.content, member.templateId)?.nameKey ??
                "creature.unknown.name",
              id: member.id,
              tag: member.tag ?? String(member.id),
              hp: member.health!.hp,
            }),
          );
        }
      },
    },
    join: { usage: "join <tag>", min: 1, max: 1, run: ([tag]) => changeParty(tag, true) },
    leave: { usage: "leave <tag>", min: 1, max: 1, run: ([tag]) => changeParty(tag, false) },
    ...(context.saves && {
      save: {
        usage: "save [name]",
        min: 0,
        max: 1,
        async run(args: readonly string[]) {
          await context.saves?.save(active(), args[0] ?? "");
          context.output(text.t("save.saved"));
        },
      },
      load: {
        usage: "load [id]",
        min: 0,
        max: 1,
        async run(args: readonly string[]) {
          await context.saves?.load(args[0]);
        },
      },
      saves: {
        usage: "saves",
        min: 0,
        async run() {
          const entries = (await context.saves?.list()) ?? [];
          for (const { id, name, kind } of entries) {
            context.output(`${id} · ${name || text.t(`ui.save.kind.${kind}`)}`);
          }
        },
      },
    }),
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
    goto: {
      usage: "goto location",
      min: 1,
      run(args) {
        const game = active();
        const requested = args[0]!;
        const index = game.state.core.world?.locations;
        const location =
          index && Object.hasOwn(index, requested) ? requested : `location.${requested}`;
        context.execute(game, { type: "dev.goto", actor: game.state.core.playerId, location });
        const name = index?.[location]?.nameKey ?? `${location}.name`;
        context.output(text.t("dev.result.goto", { name }));
      },
    },
    locations: {
      usage: "locations",
      min: 0,
      run() {
        const { core } = active().state;
        for (const { id, nameKey, generated } of Object.values(core.world?.locations ?? {})) {
          const status = generated ? "dev.location.generated" : "dev.location.pending";
          context.output(text.t("dev.result.location", { id, name: nameKey, status }));
        }
      },
    },
    sites: {
      usage: "sites",
      min: 0,
      run() {
        const { world } = active().state.core;
        for (const { id, location, position, known } of Object.values(world?.sites ?? {})) {
          const name = world?.locations[location]?.nameKey ?? `${location}.name`;
          context.output(
            text.t("dev.result.site", {
              id,
              name,
              ...position,
              status: known ? "dev.site.known" : "dev.site.hidden",
            }),
          );
        }
      },
    },
    encounter: {
      usage: "encounter",
      min: 0,
      run() {
        const game = active();
        context.execute(game, { type: "dev.encounter", actor: game.state.core.playerId });
      },
    },
    regen: {
      usage: "regen",
      min: 0,
      run() {
        const game = active();
        const { core } = game.state;
        context.execute(game, { type: "dev.regen", actor: core.playerId });
        const revision = core.world?.locations[core.activeLocationId]?.revision ?? 0;
        context.output(text.t("dev.result.regen", { revision }));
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
      usage: "heal [wounds]",
      min: 0,
      max: 1,
      run(args) {
        const game = active();
        const actor = game.state.core.playerId;
        if (args[0] === "wounds") {
          context.execute(game, { type: "dev.healWounds", actor });
          context.output(text.t("dev.result.healWounds"));
          return;
        }
        if (args.length) {
          throw new ConsoleError("dev.error.usage");
        }
        const player = game.state.location.entities[actor];
        const hp = player && maximumHealth(context.content, player);
        if (hp === undefined) {
          throw new ConsoleError("command.noTarget");
        }
        context.execute(game, { type: "dev.setHealth", actor, target: actor, hp });
        context.output(text.t("dev.result.heal", { hp }));
      },
    },
    wound: {
      usage: "wound zone [light|heavy] [id]",
      min: 1,
      max: 3,
      run([zone = "", degree, id]) {
        const game = active();
        const actor = game.state.core.playerId;
        const severity = degree === "heavy" ? "heavy" : "light";
        if (id !== undefined && degree !== "heavy" && degree !== "light") {
          throw new ConsoleError("dev.error.usage");
        }
        const selected = degree === "light" || degree === "heavy" ? id : degree;
        const target = selected === undefined ? actor : integer(selected);
        context.execute(game, { type: "dev.wound", actor, zone, severity, target });
        context.output(text.t("dev.result.wound", { id: target, zone }));
      },
    },
    hp: {
      usage: "hp points",
      min: 1,
      max: 1,
      run(args) {
        const game = active();
        const actor = game.state.core.playerId;
        const hp = integer(args[0]);
        context.execute(game, { type: "dev.setHealth", actor, target: actor, hp });
        context.output(text.t("dev.result.hp", { hp }));
      },
    },
    set: {
      usage: "set health|psi|strength|dexterity|intelligence|attention|technique value",
      min: 2,
      max: 2,
      run(args) {
        const game = active();
        const actor = game.state.core.playerId;
        const [what] = args;
        const value = integer(args[1]);
        if (what === "health" || what === "hp") {
          context.execute(game, { type: "dev.setHealth", actor, target: actor, hp: value });
          context.output(text.t("dev.result.hp", { hp: value }));
        } else if (what === "psi") {
          context.execute(game, { type: "dev.setPsi", actor, points: value });
          context.output(text.t("dev.result.psi", { points: value }));
        } else if (isAttribute(what)) {
          context.execute(game, { type: "dev.setStat", actor, attribute: what, value });
          context.output(text.t("dev.result.stat", { attribute: `attribute.${what}`, value }));
        } else {
          throw new ConsoleError("command.invalidStat");
        }
      },
    },
    stat: {
      usage: "stat strength|dexterity|intelligence|attention|technique value",
      min: 2,
      max: 2,
      run(args) {
        const attribute = args[0];
        if (!isAttribute(attribute)) {
          throw new ConsoleError("command.invalidStat");
        }
        const game = active();
        const value = integer(args[1]);
        context.execute(game, {
          type: "dev.setStat",
          actor: game.state.core.playerId,
          attribute,
          value,
        });
        context.output(text.t("dev.result.stat", { attribute: `attribute.${attribute}`, value }));
      },
    },
    morale: {
      usage: "morale id",
      min: 1,
      max: 1,
      run(args) {
        const id = integer(args[0]);
        const actor = active().state.location.entities[id];
        if (!actor?.actor) {
          throw new ConsoleError("command.noTarget");
        }
        const profile = actor.brain && context.content.brains?.[actor.brain.profileId]?.morale;
        context.output(
          text.t("dev.result.morale", {
            id,
            current: `dev.morale.${actor.combat?.morale ?? "ready"}`,
            response: `dev.morale.${profile?.outcome ?? "hold"}`,
          }),
        );
      },
    },
    perks: {
      usage: "perks",
      min: 0,
      max: 0,
      run() {
        const game = active();
        const hero = game.state.location.entities[game.state.core.playerId];
        if (!hero) {
          throw new ConsoleError("command.noTarget");
        }
        for (const perk of context.content.perks ?? []) {
          context.output(
            text.t("dev.result.perk", {
              name: perk.nameKey,
              threshold: perk.threshold,
              attribute: `attribute.${perk.attribute}`,
              state: hasPerk(context.content, hero, perk.rule)
                ? "dev.perk.unlocked"
                : "dev.perk.locked",
            }),
          );
        }
      },
    },
    duels: {
      usage: "duels",
      min: 0,
      max: 0,
      run() {
        for (const duel of duelExpectations(context.content)) {
          context.output(
            text.t("dev.result.duel", {
              from: creatureTemplate(context.content, duel.attacker)?.nameKey ?? duel.attacker,
              to: creatureTemplate(context.content, duel.defender)?.nameKey ?? duel.defender,
              weapon:
                (duel.weapon && context.content.items?.[duel.weapon]?.nameKey) ||
                "dev.duel.natural",
              expected: Math.round(duel.expected * 10) / 10,
              min: duel.minimum,
              max: duel.maximum,
            }),
          );
        }
      },
    },
    xp: {
      usage: "xp amount",
      min: 1,
      run(args) {
        const amount = integer(args[0]);
        const game = active();
        const actor = game.state.core.playerId;
        const events = context.execute(game, { type: "dev.giveXp", actor, amount });
        const gained = events.find((event) => event.type === "xpGained")?.amount ?? 0;
        const total = game.state.location.entities[actor]?.progression?.xp ?? 0;
        context.output(text.t("dev.result.xp", { gained, total }));
      },
    },
    level: {
      usage: "level number",
      min: 1,
      run(args) {
        const level = integer(args[0]);
        const game = active();
        const actor = game.state.core.playerId;
        context.execute(game, { type: "dev.setLevel", actor, level });
        context.output(text.t("dev.result.level", { level }));
      },
    },
    kill: {
      usage: "kill [id|all|hostile]",
      min: 0,
      max: 1,
      run(args) {
        const game = active();
        const actor = game.state.core.playerId;
        const scope = args[0];
        if (scope === "all" || scope === "hostile") {
          const events = context.execute(game, { type: "dev.killGroup", actor, scope });
          const count = events.filter((event) => event.type === "actorDied").length;
          context.output(text.t("dev.result.killGroup", { count }));
          return;
        }
        const target = scope === undefined ? context.actorUnderPointer() : integer(scope);
        if (target === undefined || target < 1) {
          throw new ConsoleError("command.noTarget");
        }
        context.execute(game, {
          type: "dev.setHealth",
          actor,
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
      usage: "reveal [sites]",
      min: 0,
      max: 1,
      run([target]) {
        if (target && target !== "sites") {
          throw new ConsoleError("dev.error.usage");
        }
        const game = active();
        context.execute(game, {
          type: target ? "dev.revealSites" : "dev.reveal",
          actor: game.state.core.playerId,
        });
        context.output(text.t(target ? "dev.result.revealSites" : "dev.result.reveal"));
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
    boom: {
      usage: "boom [radius] [damage]",
      min: 0,
      max: 2,
      run([radius, damage]) {
        const game = active();
        const actor = game.state.core.playerId;
        const position =
          context.pointUnderPointer?.() ?? game.state.location.entities[actor]?.position;
        if (!position) {
          throw new ConsoleError("command.noPosition");
        }
        context.execute(game, {
          type: "dev.boom",
          actor,
          position,
          radius: radius === undefined ? 3 : integer(radius),
          damage: damage === undefined ? 24 : integer(damage),
        });
        context.output(text.t("dev.result.boom", { ...position }));
      },
    },
    brain: {
      usage: "brain <id|off>",
      min: 1,
      max: 1,
      run([identifier]) {
        if (identifier === "off") {
          context.setTacticsOverlay?.();
          return;
        }
        const id = integer(identifier);
        const game = active();
        const brain = game.state.location.entities[id]?.brain;
        if (!brain) {
          throw new ConsoleError("dev.brain.missing");
        }
        const { awareness, noise, lastSeenAt } = brain.memory;
        context.output(
          text.t("dev.brain.summary", {
            id,
            profile: brain.profileId,
            awareness: `dev.brain.${awareness?.level ?? "unaware"}`,
          }),
        );
        if (noise) {
          context.output(
            text.t("dev.brain.heard", {
              kind: `noise.kind.${noise.kind}`,
              x: noise.position.x,
              y: noise.position.y,
            }),
          );
        }
        if (lastSeenAt) {
          context.output(text.t("dev.brain.seen", { ...lastSeenAt }));
        }
        const goal = game.tacticsOverlay(id)?.goal;
        if (goal) {
          context.output(text.t("dev.brain.goal", { ...goal }));
        }
        context.setTacticsOverlay?.(id);
      },
    },
    noise: {
      usage: "noise <volume|on|off>",
      min: 1,
      max: 1,
      run([argument]) {
        if (argument === "on" || argument === "off") {
          context.setNoiseOverlay?.(argument === "on");
          context.output(text.t(argument === "on" ? "dev.noise.on" : "dev.noise.off"));
        } else {
          const game = active();
          const loudness = integer(argument);
          context.execute(game, { type: "dev.noise", actor: game.state.core.playerId, loudness });
          context.setNoiseOverlay?.(true);
          context.output(text.t("dev.noise.emitted", { loudness }));
        }
      },
    },
    light: {
      usage: "light",
      min: 0,
      max: 0,
      run() {
        const game = active();
        const { location, core } = game.state;
        const point = location.entities[core.playerId]?.position;
        if (!point) {
          throw new ConsoleError("command.noPosition");
        }
        context.output(text.t("dev.light.title", point));
        for (
          let y = Math.max(0, point.y - 3);
          y <= Math.min(location.height - 1, point.y + 3);
          y += 1
        ) {
          const row: string[] = [];
          for (
            let x = Math.max(0, point.x - 5);
            x <= Math.min(location.width - 1, point.x + 5);
            x += 1
          ) {
            row.push(String(game.lightLevel({ x, y })).padStart(3, " "));
          }
          context.output(row.join(" "));
        }
      },
    },
    fullbright: {
      usage: "fullbright",
      min: 0,
      max: 0,
      run() {
        const game = active();
        const { playerId, fullbright } = game.state.core;
        const enabled = !fullbright;
        context.execute(game, { type: "dev.fullbright", actor: playerId, enabled });
        context.output(text.t(enabled ? "dev.light.fullbright.on" : "dev.light.fullbright.off"));
      },
    },
    time: {
      usage: "time | time +N[t|s|m] | time set HH:MM | time skip N[t|s|m|h|d]",
      min: 0,
      max: 2,
      run(args) {
        const game = active();
        if (!args.length) {
          const time = gameDateLabel(
            text,
            game.state.core.time,
            context.content.calendar,
            true,
            true,
          );
          context.output(
            text.t("dev.result.clock", {
              time,
              period: `ui.calendar.period.${dayPeriod(context.content, game.state.core.time)}`,
            }),
          );
          return;
        }
        if (args[0] === "set") {
          const match = /^(\d{1,2}):(\d{2})$/u.exec(args[1] ?? "");
          const hour = Number(match?.[1]);
          const minute = Number(match?.[2]);
          if (!match || hour >= 24 || minute >= 60) {
            throw new ConsoleError("command.invalidTime");
          }
          context.execute(game, {
            type: "dev.setTime",
            actor: game.state.core.playerId,
            minute: hour * 60 + minute,
          });
          context.output(
            text.t("dev.result.clockSet", {
              time: formatGameDate(game.state.core.time, context.content.calendar).time,
            }),
          );
          return;
        }
        if (args[0] === "skip") {
          const ticks = duration(args[1], true);
          const before = game.state.core.time;
          context.execute(game, { type: "dev.skipTime", actor: game.state.core.playerId, ticks });
          context.output(text.t("dev.result.time", { ticks: game.state.core.time - before }));
          return;
        }
        if (args.length !== 1) {
          throw new ConsoleError("dev.error.usage");
        }
        const ticks = duration(args[0]);
        const before = game.state.core.time;
        context.execute(game, { type: "dev.advanceTime", actor: game.state.core.playerId, ticks });
        context.output(text.t("dev.result.time", { ticks: game.state.core.time - before }));
      },
    },
    needs: {
      usage: "needs",
      min: 0,
      max: 0,
      run() {
        const game = active();
        const { core, location } = game.state;
        const needs = location.entities[core.playerId]?.needs;
        const rules = context.content.needs;
        if (!needs || !rules) {
          throw new ConsoleError("command.noNeeds");
        }
        for (const gauge of needGauges) {
          const stage = needStage(rules, needs, gauge);
          context.output(
            text.t("dev.need.value", {
              gauge: `ui.needs.${gauge}`,
              percent: needPercent(rules, needs, gauge),
              state:
                (stage && context.content.effects?.[stage.effect]?.nameKey) ??
                `ui.needs.${gauge}.normal`,
            }),
          );
        }
      },
    },
    hunger: {
      usage: "hunger 0..100",
      min: 1,
      max: 1,
      run([value]) {
        const game = active();
        const percent = integer(value);
        context.execute(game, {
          type: "dev.setNeed",
          actor: game.state.core.playerId,
          gauge: "satiety",
          percent: 100 - percent,
        });
        context.output(text.t("dev.need.hunger", { percent }));
      },
    },
    rest: {
      usage: "rest 0..100",
      min: 1,
      max: 1,
      run([value]) {
        const game = active();
        const percent = integer(value);
        context.execute(game, {
          type: "dev.setNeed",
          actor: game.state.core.playerId,
          gauge: "rest",
          percent,
        });
        context.output(text.t("dev.need.rest", { percent }));
      },
    },
    where: {
      usage: "where tag",
      min: 1,
      max: 1,
      run([value]) {
        const world = active().state.core.world;
        const npc = value && Object.hasOwn(world?.npcs ?? {}, value) && world?.npcs?.[value];
        if (!npc || !world) {
          throw new ConsoleError("dev.error.npc");
        }
        const status = npc.dead ? "dead" : world.offstage?.[value!] ? "offstage" : "present";
        context.output(
          text.t(`dev.npc.${status}`, { tag: value!, id: npc.id, location: npc.location }),
        );
      },
    },
    npcs: {
      usage: "npcs",
      min: 0,
      max: 0,
      run() {
        const game = active();
        const { time, world } = game.state.core;
        if (!world || !Object.keys(world.npcs ?? {}).length) {
          context.output(text.t("dev.npc.empty"));
          return;
        }
        for (const [tag, npc] of Object.entries(world.npcs ?? {})) {
          const waiting = world.offstage?.[tag];
          const status = npc.dead ? "dead" : waiting ? "offstage" : "present";
          context.output(text.t(`dev.npc.${status}`, { tag, id: npc.id, location: npc.location }));
          const entity = waiting?.entity ?? game.locations.get(npc.location)?.entities[npc.id];
          const next = entity && nextNpcDuty(context.content, world, entity, time);
          if (next) {
            context.output(
              text.t("dev.npc.next", {
                location: next.location,
                time: gameDateLabel(text, next.time, context.content.calendar),
              }),
            );
          }
        }
      },
    },
    schedule: {
      usage: "schedule id",
      min: 1,
      max: 1,
      run([value]) {
        const game = active();
        const actor = game.state.location.entities[Number(value)];
        const entries = actor?.schedule && context.content.schedules?.[actor.schedule];
        if (!entries || !actor) {
          throw new ConsoleError("dev.error.schedule");
        }
        const now = scheduledAtTime(context.content, actor, game.state.core.time);
        const clock = (minute: number) =>
          [Math.floor(minute / 60), minute % 60]
            .map((part) => String(part).padStart(2, "0"))
            .join(":");
        for (const entry of entries) {
          context.output(
            text.t("dev.result.schedule", {
              current: now === entry ? "›" : " ",
              from: clock(entry.from),
              to: clock(entry.to),
              place: "zone" in entry.place ? entry.place.zone : entry.place.tag,
              activity: `ui.schedule.activity.${entry.activity}`,
            }),
          );
        }
      },
    },
    effect: {
      usage: "effect template|bleed [ticks]",
      min: 1,
      max: 2,
      run(args) {
        const game = active();
        const name = args[0] ?? "";
        if (name === "bleed") {
          const ticks = args.length === 2 ? integer(args[1]) : 6 * TICKS_PER_SECOND;
          context.execute(game, {
            type: "dev.bleed",
            actor: game.state.core.playerId,
            duration: ticks,
          });
          context.output(text.t("dev.result.effect", { name: "dev.effect.bleed", ticks }));
          return;
        }
        const effectId = name.includes(".") ? name : `effect.${name}`;
        if (!isEffectId(effectId) || !context.content.effects?.[effectId]) {
          throw new ConsoleError("command.unknownEffect");
        }
        const template = context.content.effects[effectId];
        const ticks = args.length === 2 ? integer(args[1]) : template.duration;
        context.execute(game, {
          type: "dev.effect",
          actor: game.state.core.playerId,
          effectId,
          duration: ticks,
        });
        context.output(text.t("dev.result.effect", { name: template.nameKey, ticks }));
      },
    },
    uneffect: {
      usage: "uneffect template|bleed|all",
      min: 1,
      max: 1,
      run(args) {
        const game = active();
        const name = args[0] ?? "";
        const effectId =
          name === "all" || name === "bleed" || name.includes(".") ? name : `effect.${name}`;
        if (effectId !== "all" && effectId !== "bleed" && !isEffectId(effectId)) {
          throw new ConsoleError("command.unknownEffect");
        }
        context.execute(game, {
          type: "dev.removeEffect",
          actor: game.state.core.playerId,
          effectId,
        });
        context.output(text.t("dev.result.uneffect"));
      },
    },
    psi: {
      usage: "psi points",
      min: 1,
      max: 1,
      run(args) {
        const game = active();
        const points = integer(args[0]);
        context.execute(game, { type: "dev.setPsi", actor: game.state.core.playerId, points });
        context.output(text.t("dev.result.psi", { points }));
      },
    },
    seed: {
      usage: "seed",
      min: 0,
      run() {
        context.output(text.t("dev.result.seed", { seed: active().state.core.meta.worldSeed }));
      },
    },
    dream: {
      usage: "dream [cold|warm]",
      min: 0,
      max: 1,
      run([kind = "cold"]) {
        if ((kind !== "cold" && kind !== "warm") || !context.openDream) {
          throw new ConsoleError("dev.error.usage");
        }
        context.openDream(kind);
      },
    },
    quest: {
      usage: "quest id start|stage stage|done|fail",
      min: 2,
      max: 3,
      run([name, op, stage]) {
        const game = active();
        const quest = name?.startsWith("quest.") ? name : `quest.${name}`;
        if (!validQuest(context.content, quest)) {
          throw new ConsoleError("command.noQuest");
        }
        const effect =
          op === "start" && stage === undefined
            ? ({ type: "startQuest", quest } as const)
            : op === "stage" && isScriptKey(stage)
              ? ({ type: "setQuestStage", quest, stage } as const)
              : (op === "done" || op === "fail") && stage === undefined
                ? ({
                    type: "finishQuest",
                    quest,
                    status: op === "done" ? "done" : "failed",
                  } as const)
                : undefined;
        if (!effect) {
          throw new ConsoleError("dev.error.usage");
        }
        context.execute(game, { type: "dev.quest", actor: game.state.core.playerId, effect });
        const current = game.state.core.quests?.[quest];
        context.output(
          text.t("dev.result.quest", {
            id: quest,
            stage: current?.stage ?? "—",
            status: `ui.journal.status.${current?.status ?? "unstarted"}`,
          }),
        );
      },
    },
    quests: {
      usage: "quests",
      min: 0,
      max: 0,
      run() {
        const entries = Object.entries(active().state.core.quests ?? {});
        if (!entries.length) {
          context.output(text.t("ui.journal.empty"));
        }
        for (const [id, progress] of entries) {
          if (progress) {
            context.output(
              text.t("dev.result.quest", {
                id,
                stage: progress.stage,
                status: `ui.journal.status.${progress.status}`,
              }),
            );
          }
        }
      },
    },
    money: {
      usage: "money count",
      min: 1,
      max: 1,
      run([value]) {
        const game = active();
        const count = integer(value);
        context.execute(game, { type: "dev.money", actor: game.state.core.playerId, count });
        context.output(text.t("dev.result.money", { count }));
      },
    },
    restock: {
      usage: "restock [merchant]",
      min: 0,
      max: 1,
      run([id]) {
        const game = active();
        const { npc } = merchant(game, id);
        context.execute(game, {
          type: "dev.restock",
          actor: game.state.core.playerId,
          target: npc.id,
        });
        context.output(text.t("dev.result.restock", { id: npc.id }));
      },
    },
    prices: {
      usage: "prices",
      min: 0,
      max: 0,
      run() {
        const game = active();
        const { npc, template } = merchant(game);
        const { core } = game.state;
        context.output(
          text.t("dev.result.prices", {
            sell: template.markup,
            buy: template.markdown,
            rep: npc.faction ? reputation(core, npc.faction) : 0,
          }),
        );
        const listed = new Set(npc.inventory?.items.map(({ templateId }) => templateId));
        for (const id of listed) {
          const item = context.content.items?.[id];
          const price = merchantPrices(context.content, core, npc, { templateId: id });
          if (item && price) {
            context.output(
              text.t("dev.result.price", {
                name: item.nameKey,
                base: item.value ?? 0,
                buy: price.buy,
                sell: price.sell,
              }),
            );
          }
        }
      },
    },
    rep: {
      usage: "rep faction [value]",
      min: 1,
      max: 2,
      run([name, raw]) {
        const game = active();
        const faction = name?.startsWith("faction.") ? name : `faction.${name}`;
        if (!isKnownFaction(context.content, faction)) {
          throw new ConsoleError("command.invalidReputation");
        }
        if (raw !== undefined) {
          context.execute(game, {
            type: "dev.reputation",
            actor: game.state.core.playerId,
            faction,
            value: integer(raw),
          });
        }
        context.output(
          text.t("dev.result.rep", {
            faction: context.content.factionNames?.[faction] ?? faction,
            value: reputation(game.state.core, faction),
          }),
        );
      },
    },
    dialog: {
      usage: "dialog id",
      min: 1,
      max: 1,
      run([name]) {
        const game = active();
        const id = name?.startsWith("dialog.") ? name : `dialog.${name}`;
        if (!isScriptKey(id) || !context.content.dialogs?.[id as `dialog.${string}`]) {
          throw new ConsoleError("command.dialogUnavailable");
        }
        context.execute(game, {
          type: "dev.dialog",
          actor: game.state.core.playerId,
          dialog: id as `dialog.${string}`,
        });
        context.output(text.t("dev.result.dialog"));
      },
    },
    code: {
      usage: "code key",
      min: 1,
      max: 1,
      run([key]) {
        const value =
          isScriptKey(key) &&
          Object.hasOwn(context.content.doorCodes ?? {}, key) &&
          active().state.core.flags?.[key];
        if (typeof value !== "string") {
          throw new ConsoleError("command.noKeypad");
        }
        context.output(text.t("dev.result.code", { code: value }));
      },
    },
    codes: {
      usage: "codes [places]",
      min: 0,
      max: 1,
      run([places]) {
        if (places !== undefined && places !== "places") {
          throw new ConsoleError("dev.error.usage");
        }
        const game = active();
        context.execute(game, {
          type: "dev.noteCodes",
          actor: game.state.core.playerId,
          places: places === "places",
        });
        const count = Object.keys(game.state.core.codes ?? {}).length;
        context.output(text.t("dev.result.codes", { count }));
      },
    },
    hack: {
      usage: "hack secret|win",
      min: 1,
      max: 1,
      run([subcommand]) {
        const game = active();
        const session = game.state.core.interaction;
        if (session?.kind !== "hack") {
          throw new ConsoleError("command.noHack");
        }
        if (subcommand === "secret") {
          context.output(text.t("dev.result.hack.secret", { secret: session.secret }));
        } else if (subcommand === "win") {
          context.execute(game, { type: "dev.hackWin", actor: game.state.core.playerId });
          context.output(text.t("dev.result.hack.win"));
        } else {
          throw new ConsoleError("dev.error.usage");
        }
      },
    },
    terminal: {
      usage: "terminal id",
      min: 1,
      max: 1,
      run([name]) {
        const game = active();
        const id = (
          name?.startsWith("terminal.") ? name : `terminal.${name}`
        ) as `terminal.${string}`;
        if (!isScriptKey(id) || !context.content.terminals?.[id]) {
          throw new ConsoleError("command.noTerminal");
        }
        context.execute(game, {
          type: "dev.terminal",
          actor: game.state.core.playerId,
          terminal: id,
        });
        context.output(text.t("dev.result.terminal"));
      },
    },
    flag: {
      usage: "flag key [value]",
      min: 1,
      max: 2,
      run([key, raw]) {
        const game = active();
        if (!isScriptKey(key)) {
          throw new ConsoleError("command.invalidFlag");
        }
        if (raw !== undefined) {
          const number = raw.trim() ? Number(raw) : NaN;
          const value =
            raw === "true"
              ? true
              : raw === "false"
                ? false
                : Number.isFinite(number)
                  ? number
                  : raw;
          context.execute(game, {
            type: "dev.setFlag",
            actor: game.state.core.playerId,
            key,
            value,
          });
        }
        const flags = game.state.core.flags ?? {};
        context.output(
          Object.hasOwn(flags, key)
            ? text.t("dev.result.flag", { key, value: JSON.stringify(flags[key]) })
            : text.t("dev.result.flagUnset", { key }),
        );
      },
    },
    flags: {
      usage: "flags",
      min: 0,
      max: 0,
      run() {
        const flags = active().state.core.flags ?? {};
        const keys = Object.keys(flags).sort();
        if (!keys.length) {
          context.output(text.t("dev.result.noFlags"));
        }
        for (const key of keys) {
          context.output(text.t("dev.result.flag", { key, value: JSON.stringify(flags[key]) }));
        }
      },
    },
    trigger: {
      usage: "trigger id",
      min: 1,
      max: 1,
      run([trigger]) {
        const game = active();
        const events = context.execute(game, {
          type: "dev.trigger",
          actor: game.state.core.playerId,
          trigger: trigger ?? "",
        });
        context.output(
          text.t(
            events.some(({ type }) => type === "triggered")
              ? "dev.result.triggered"
              : "dev.result.triggerSkipped",
            { trigger: trigger ?? "" },
          ),
        );
      },
    },
    rooms: {
      usage: "rooms",
      min: 0,
      run() {
        const { facility } = active().state.location;
        if (!facility) {
          context.output(text.t("dev.facility.none"));
          return;
        }
        for (const room of facility.rooms) {
          context.output(
            text.t("dev.room", {
              id: room.id,
              zone: room.zone,
              role: room.role,
              score: room.score,
            }),
          );
        }
      },
    },
    staff: {
      usage: "staff",
      min: 0,
      run() {
        const { core, location } = active().state;
        const plan = location.facility && core.world?.facilities?.[location.facility.id];
        if (!plan?.traces?.staff.length) {
          context.output(text.t("dev.traces.none"));
          return;
        }
        const rules = context.content.facilities?.find(({ id }) => id === plan.id)?.traces;
        for (const member of plan.traces.staff) {
          context.output(
            text.t("dev.traces.staff", {
              id: member.id,
              name: text.t("trace.name.full.nom", {
                first: { kind: "nounKey", key: member.name },
                last: { kind: "nounKey", key: member.surname },
              }),
              job: rules?.staff?.[Number(member.job)]?.title ?? "—",
              cabin: `${member.cabin.level} #${member.cabin.room}`,
              work: `${member.work.level} #${member.work.room}`,
              fate: `dev.traces.fate.${member.fate}`,
              clearance: member.clearance,
            }),
          );
        }
      },
    },
    scenes: {
      usage: "scenes",
      min: 0,
      run() {
        const { core } = active().state;
        const entries = Object.entries(core.world?.traces?.scenes ?? {});
        if (!entries.length) {
          context.output(text.t("dev.traces.none"));
        }
        for (const [id, assignment] of entries) {
          context.output(text.t("dev.traces.scene", { id, level: assignment.levels[0] ?? "—" }));
        }
      },
    },
    story: {
      usage: "story <id>",
      min: 1,
      run([id]) {
        const { core } = active().state;
        const locations = id && core.world?.traces?.stories[id];
        const story = id && context.content.traces?.stories[id];
        if (!story || !locations) {
          context.output(text.t("dev.traces.none"));
          return;
        }
        for (const [i, fragment] of story.fragments.entries()) {
          context.output(
            text.t("dev.traces.scene", {
              id: `${id}.${fragment.id}`,
              level: locations.levels[i] ?? "—",
            }),
          );
        }
      },
    },
    facility: {
      usage: "facility",
      min: 0,
      run() {
        const { core, location } = active().state;
        const plan = location.facility && core.world?.facilities?.[location.facility.id];
        if (!plan) {
          context.output(text.t("dev.facility.none"));
          return;
        }
        context.output(
          text.t("dev.facility.plan", { id: plan.id, status: plan.mainOn ? "on" : "off" }),
        );
        for (const [id, { seed, off }] of Object.entries(plan.levels)) {
          context.output(text.t("dev.facility.level", { id, seed, off: off.join(", ") || "—" }));
          for (const scene of plan.traces?.scenes[id] ?? []) {
            context.output(text.t("dev.traces.scene", { id: scene.id, level: id }));
          }
        }
        for (const [id, levels] of Object.entries(plan.traces?.stories ?? {})) {
          context.output(text.t("dev.traces.scene", { id, level: levels.join(", ") }));
        }
        for (const pattern of location.facility?.traces?.patterns ?? []) {
          context.output(
            text.t("dev.traces.pattern", { id: pattern.id, variant: pattern.variant }),
          );
          if (pattern.dependency) {
            const { barrier, holder, clue } = pattern.dependency;
            context.output(text.t("dev.traces.chain", { barrier, holder, clue }));
          }
        }
        if (plan.traces?.staff.length) {
          entries.staff!.run([]);
        }
      },
    },
    power: {
      usage: "power <circuit> on|off",
      min: 2,
      run([circuit, mode]) {
        if (!circuit || (mode !== "on" && mode !== "off")) {
          throw new ConsoleError("dev.error.usage");
        }
        const game = active();
        context.execute(game, {
          type: "dev.power",
          actor: game.state.core.playerId,
          circuit,
          on: mode === "on",
        });
        context.output(text.t("dev.facility.power", { circuit, mode }));
      },
    },
    gen: {
      usage:
        "gen maze [width [height [passage [loops%]]]] | gen sewer | gen lab [depth] [zones] | gen ship [zones] | gen view lab|ship|sewer [depth [seed]]",
      min: 1,
      max: 5,
      run(args) {
        const [kind, columns, lines = "25", passage = "1", loops = "25"] = args;
        const game = active();
        const {
          world,
          meta: { worldSeed },
        } = game.state.core;
        if (kind === "view") {
          const [, name, depthArg = "1", seed = worldSeed] = args;
          const generator = dungeonPreviews.find((candidate) => candidate === name);
          if (!generator || !context.openDungeonPreview || args.length > 4 || !seed) {
            throw new ConsoleError("dev.error.usage");
          }
          context.openDungeonPreview(generator, seed, integer(depthArg));
          return;
        }
        if (kind !== "maze") {
          const generator = dungeonPreviews.find((name) => name === kind);
          const overlay = args.at(-1) === "zones";
          const parameters = args.length - Number(overlay);
          const result =
            generator &&
            previewDungeon(
              context.content,
              Object.values(world?.locations ?? {}),
              generator,
              worldSeed,
              integer(columns === "zones" ? "1" : (columns ?? "1")),
              overlay,
            );
          if (!result || parameters > (kind === "lab" ? 2 : 1)) {
            throw new ConsoleError("dev.error.usage");
          }
          context.output(
            text.t("dev.gen.dungeon", {
              name: text.t(`${result.id}.name`),
              width: result.width,
              height: result.height,
              sections: result.sections,
            }),
          );
          result.lines.forEach((line) => context.output(line));
          if (overlay) {
            for (const { label, id, power } of result.zones) {
              context.output(
                text.t("dev.facility.zone", {
                  label,
                  id,
                  mode: power === undefined ? "—" : power ? "on" : "off",
                }),
              );
            }
            for (const { id, zone, role, score, relaxed } of result.rooms) {
              context.output(text.t("dev.room", { id, zone, role, score }));
              if (relaxed?.length) {
                context.output(
                  text.t("dev.trace.gen.relaxed", { id, role, rules: relaxed.join(", ") }),
                );
              }
            }
          }
          return;
        }
        const width = integer(columns ?? "43");
        const height = integer(lines);
        const passageWidth = integer(passage);
        const deadEndRemoval = integer(loops);
        if (
          width < 12 ||
          width > 66 ||
          height < 12 ||
          height > 60 ||
          passageWidth < 1 ||
          passageWidth > 4 ||
          deadEndRemoval < 0 ||
          deadEndRemoval > 100
        ) {
          throw new ConsoleError("dev.error.usage");
        }
        const rng = new Rng(createRngState(deriveSeed(worldSeed, "preview", kind)));
        const tiles = generateMaze(
          { width, height, floor: 0, wall: 1, passageWidth, deadEndRemoval },
          [],
          rng,
        );
        context.output(text.t("dev.gen.maze", { width, height, passageWidth, deadEndRemoval }));
        for (let row = 0; row < height; row += 1) {
          context.output(
            Array.from(tiles.subarray(row * width, (row + 1) * width), (tile) =>
              tile === 0 ? "." : "#",
            ).join(""),
          );
        }
      },
    },
    memo: {
      usage: "memo open|reset",
      min: 1,
      max: 1,
      run([verb]) {
        if (verb !== "open" && verb !== "reset") {
          throw new ConsoleError("dev.error.usage");
        }
        const game = active();
        context.execute(game, {
          type: "dev.memo",
          actor: game.state.core.playerId,
          open: verb === "open",
        });
        context.output(text.t(`dev.memo.${verb}`));
      },
    },
    weather: {
      usage: "weather | weather set clear|overcast|rain|fog|storm|auto | weather forecast",
      min: 0,
      max: 2,
      run([verb, value]) {
        const game = active();
        const { core, location } = game.state;
        const { content } = context;
        const rules = content.weather;
        if (!rules) {
          context.output(text.t("dev.weather.unavailable"));
          return;
        }
        const region = weatherRegion(rules, core, location);
        const forecast = (at: number) => weatherAt(core.meta.worldSeed, at, region, rules);
        if (verb === "set" && (isWeatherKind(value) || value === "auto")) {
          context.execute(game, {
            type: "dev.setFlag",
            actor: core.playerId,
            key: WEATHER_OVERRIDE,
            value,
          });
          context.output(
            text.t(value === "auto" ? "dev.weather.auto" : "dev.weather.override", {
              weather: `weather.kind.${value}`,
            }),
          );
        } else if (verb === "forecast" && value === undefined) {
          const next = (Math.floor(core.time / rules.interval) + 1) * rules.interval;
          for (let index = 0; index < 4; index += 1) {
            const at = next + index * rules.interval;
            context.output(
              text.t("dev.weather.forecast", {
                at: gameDateLabel(text, at, content.calendar, true),
                weather: `weather.kind.${forecast(at).kind}`,
              }),
            );
          }
        } else if (verb === undefined) {
          const current = localWeather(content, core, location);
          context.output(
            current
              ? text.t("dev.weather.current", {
                  weather: `weather.kind.${current.kind}`,
                  strength: current.strength,
                })
              : text.t("dev.weather.indoors"),
          );
        } else {
          throw new ConsoleError("dev.error.usage");
        }
      },
    },
    log: {
      usage: `log ${traceChannels.join("|")} on|off`,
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
