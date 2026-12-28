import type { Translator } from "../i18n";
import { TICKS_PER_MINUTE, TICKS_PER_SECOND } from "../sim/core/time";
import { effectiveStats } from "../sim/rules/combat";
import { needScaledValue, recoveryPercent } from "../sim/rules/needs";
import { sightRadius, woundsOf } from "../sim/rules/wounds";
import type { ActiveEffect } from "../sim/state/effects";
import type { DeepReadonly } from "../sim/state/readonly";
import type { Entity } from "../sim/state/state";
import type { ContentRegistry, EffectTemplate } from "../sim/templates";

export interface EffectNote {
  readonly name: string;
  readonly good: boolean;
  /** What it does, in numbers where there are any. */
  readonly does: string;
  /** How long it stays or what it waits for. */
  readonly left: string;
  /** What comes when it ends. */
  readonly after?: string;
  /** Needs help: a splint, a bandage. */
  readonly urgent?: true;
}

export interface EffectTotal {
  readonly name: string;
  readonly value: string;
  readonly good: boolean;
}

const HOUR = 60 * TICKS_PER_MINUTE;
const statistics = [
  "hitBonus",
  "speed",
  "armor",
  "strength",
  "dexterity",
  "intelligence",
  "attention",
  "technique",
] as const;
type Statistic = (typeof statistics)[number];

const signed = (value: number) => (value < 0 ? `−${-value}` : `+${value}`);
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** «4 с», «12 мин», «3 ч»: a glance is enough. */
export function shortSpan(text: Translator, ticks: number): string {
  const seconds = Math.max(0, Math.ceil(ticks / TICKS_PER_SECOND));
  return seconds < 60
    ? text.t("ui.span.seconds", { value: seconds })
    : seconds < 3600
      ? text.t("ui.span.minutes", { value: Math.round(seconds / 60) })
      : text.t("ui.span.hours", { value: Math.round(seconds / 3600) });
}

export function createEffectWords(text: Translator, content: ContentRegistry) {
  const amount = (statistic: Statistic, value: number) =>
    text.t(statistic === "hitBonus" ? "ui.effect.percent" : "ui.effect.amount", {
      value: signed(value),
    });

  /** The loss of health in a span a person can feel. */
  function loss(damage: number, interval: number): string {
    const key =
      interval <= TICKS_PER_SECOND
        ? "second"
        : interval <= HOUR && interval > HOUR / 2
          ? "hour"
          : "";
    return key
      ? text.t(`ui.effect.loss.${key}`, { value: damage })
      : text.t("ui.effect.loss.span", { value: damage, span: shortSpan(text, interval) });
  }

  function template(
    actor: DeepReadonly<Entity>,
    effect: EffectTemplate,
    stacks: number,
  ): readonly string[] {
    const scaled = (read: (one: EffectTemplate) => number | undefined, baseline: number) =>
      needScaledValue(content, actor.needs, effect, read, baseline);
    const words = statistics.flatMap((statistic) => {
      const value = scaled(({ modifiers }) => modifiers?.[statistic], 0) * stacks;
      return value
        ? [`${text.t(`ui.effect.statistic.${statistic}`)} ${amount(statistic, value)}`]
        : [];
    });
    if (effect.periodic) {
      words.push(loss(effect.periodic.damage * stacks, effect.periodic.interval));
    }
    for (const field of ["healthRecovery", "psiRecovery"] as const) {
      const percent = scaled((one) => one[field], 100);
      if (percent < 100) {
        words.push(text.t(`ui.effect.${field}.${percent > 0 ? "slow" : "none"}`));
      }
    }
    if (effect.suppressesWounds) {
      words.push(text.t("ui.effect.painless"));
    }
    return words;
  }

  function injury(actor: DeepReadonly<Entity>, effect: DeepReadonly<ActiveEffect>) {
    const entry = woundsOf(content, actor).find((one) => one.effect === effect);
    if (!entry) {
      return;
    }
    const { wound, profile } = entry;
    const { hit, speed, sight, sightCap, blockedGrip } =
      profile[wound.treated ? "light" : wound.severity];
    const words = [
      hit && `${text.t("ui.effect.statistic.hitBonus")} ${amount("hitBonus", -hit)}`,
      speed &&
        `${text.t("ui.effect.statistic.speed")} ${text.t("ui.effect.percent", { value: signed(speed - 100) })}`,
      (sight || sightCap) &&
        `${text.t("ui.effect.statistic.sight")} ${sightCap ?? signed(-(sight ?? 0))}`,
      blockedGrip && text.t("ui.effect.noGrip"),
    ].filter((word) => typeof word === "string");
    const open = wound.severity === "heavy" && !wound.treated;
    return { words, needs: open ? profile.treatment : undefined };
  }

  function notes(actor: DeepReadonly<Entity>, now: number): EffectNote[] {
    const found: { note: EffectNote; until: number }[] = [];
    const suppressed = actor.effects?.some(
      ({ effectId }) => content.effects?.[effectId]?.suppressesWounds,
    );
    if (actor.bleeding) {
      const left = actor.bleeding.until - now;
      const lasting = left > 24 * HOUR;
      found.push({
        until: lasting ? 0 : actor.bleeding.until,
        note: {
          name: text.t("ui.world.bleeding"),
          good: false,
          does: text.t("ui.character.bleeding"),
          left: lasting
            ? text.t("ui.effect.needs.bandage")
            : text.t("ui.effect.left", { span: shortSpan(text, left) }),
          ...(lasting && { urgent: true }),
        },
      });
    }
    for (const effect of actor.effects ?? []) {
      const active = content.effects?.[effect.effectId];
      if (!active) {
        continue;
      }
      const wound = injury(actor, effect);
      const words = wound
        ? suppressed
          ? [text.t("ui.effect.numb")]
          : wound.words
        : template(actor, active, effect.stacks);
      const next = active.after && content.effects?.[active.after];
      const left = effect.expiresAt - now;
      const track = active.need && content.needs?.[active.need];
      const since =
        track && actor.needs && active.need
          ? (track.maximum - actor.needs[active.need]) / Math.abs(track.awake)
          : 0;
      found.push({
        // What needs help goes first, what passes by itself in the order it passes, hunger last.
        until: wound?.needs ? 0 : active.need ? Infinity : effect.expiresAt,
        note: {
          name:
            effect.stacks > 1
              ? text.t("ui.effect.stack", { name: active.nameKey, stacks: effect.stacks })
              : text.t(active.nameKey),
          good: active.kind === "buff",
          does: capital(words.join(", ") || text.t("ui.effect.harmless")),
          left: wound?.needs
            ? text.t(`ui.effect.needs.${wound.needs}`)
            : active.need
              ? text.t(`ui.effect.since.${active.need}`, { span: shortSpan(text, since) })
              : text.t(wound ? "ui.effect.heals" : "ui.effect.left", {
                  span: shortSpan(text, left),
                }),
          ...(wound?.needs && { urgent: true }),
          ...(next && {
            after: text.t("ui.effect.after", {
              name: text.t(next.nameKey).toLowerCase(),
              does: template(actor, next, 1).join(", "),
            }),
          }),
        },
      });
    }
    return found.sort((a, b) => a.until - b.until).map(({ note }) => note);
  }

  /** What all of it together does to the body now, compared to the same body without it. */
  function totals(actor: DeepReadonly<Entity>): EffectTotal[] {
    const free = { ...actor, effects: [] };
    const now = effectiveStats(content, actor);
    const usual = effectiveStats(content, free);
    const rows: EffectTotal[] = [];
    const add = (statistic: string, value: string, good: boolean) => {
      rows.push({ name: capital(text.t(`ui.effect.statistic.${statistic}`)), value, good });
    };
    for (const statistic of statistics) {
      const change = now[statistic] - usual[statistic];
      if (change) {
        add(statistic, amount(statistic, change), change > 0);
      }
    }
    const sight = sightRadius(content, actor) - sightRadius(content, free);
    if (sight) {
      add("sight", signed(sight), sight > 0);
    }
    const perHour = (actor.effects ?? []).reduce((sum, { effectId, stacks }) => {
      const periodic = content.effects?.[effectId]?.periodic;
      return sum + (periodic ? (periodic.damage * stacks * HOUR) / periodic.interval : 0);
    }, 0);
    if (perHour) {
      const perSecond = perHour / (HOUR / TICKS_PER_SECOND);
      const fast = perSecond >= 1;
      const value = Math.round((fast ? perSecond : perHour) * 10) / 10;
      add("health", text.t(`ui.effect.rate.${fast ? "second" : "hour"}`, { value }), false);
    }
    for (const field of ["healthRecovery", "psiRecovery"] as const) {
      const percent = recoveryPercent(content, actor, field);
      if (percent < 100) {
        add(field, text.t("ui.character.percent", { value: percent }), false);
      }
    }
    return rows;
  }

  return { notes, totals };
}
