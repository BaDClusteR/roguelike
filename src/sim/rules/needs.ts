import type { EffectId } from "../state/effects";
import type { DeepReadonly } from "../state/readonly";
import type { Entity } from "../state/state";
import type { ContentRegistry, EffectTemplate } from "../templates";

export const needGauges = ["satiety", "rest"] as const;
export type NeedGauge = (typeof needGauges)[number];
export type Needs = Record<NeedGauge, number>;

export interface NeedStage {
  readonly atMost: number;
  readonly effect: EffectId;
  readonly statusKey?: string;
}

interface NeedTrack {
  readonly maximum: number;
  readonly awake: number;
  readonly sleeping: number;
  /** Highest severity first. */
  readonly stages: readonly NeedStage[];
}

export type NeedsRules = Readonly<Record<NeedGauge, NeedTrack>> & {
  readonly depletionCanKill: boolean;
  readonly previousMaximum?: Readonly<Needs>;
};

export function initialNeeds(rules: NeedsRules): Needs {
  return { satiety: rules.satiety.maximum, rest: rules.rest.maximum };
}

export function needStage(
  rules: NeedsRules,
  needs: Readonly<Needs>,
  gauge: NeedGauge,
): NeedStage | undefined {
  return rules[gauge].stages.find(({ atMost }) => needs[gauge] <= atMost);
}

export function needPercent(rules: NeedsRules, needs: Readonly<Needs>, gauge: NeedGauge): number {
  return Math.round((needs[gauge] / rules[gauge].maximum) * 100);
}

export function nextNeedChange(
  rules: NeedsRules,
  needs: Readonly<Needs>,
  sleeping: boolean,
): number {
  let delay = Infinity;
  for (const gauge of needGauges) {
    const track = rules[gauge];
    const rate = sleeping ? track.sleeping : track.awake;
    for (const { atMost } of track.stages) {
      if (rate < 0 && needs[gauge] > atMost) {
        delay = Math.min(delay, Math.ceil((needs[gauge] - atMost) / -rate));
      } else if (rate > 0 && needs[gauge] <= atMost) {
        delay = Math.min(delay, Math.ceil((atMost + 1 - needs[gauge]) / rate));
      }
    }
    const index = track.stages.findIndex(({ atMost }) => needs[gauge] <= atMost);
    if (index > 0 && rate !== 0) {
      const top = track.stages[index]!.atMost;
      const span = top - track.stages[index - 1]!.atMost;
      const progress = Math.floor(((top - needs[gauge]) * 100) / span);
      const threshold =
        rate < 0
          ? top - Math.ceil(((progress + 1) * span) / 100)
          : top - Math.ceil((progress * span) / 100) + 1;
      const ticks = Math.ceil(Math.abs(needs[gauge] - threshold) / Math.abs(rate));
      delay = Math.min(delay, Math.max(1, ticks));
    }
  }
  return delay;
}

export function needScaledValue(
  content: ContentRegistry,
  needs: Readonly<Needs> | undefined,
  template: EffectTemplate,
  value: (effect: EffectTemplate) => number | undefined,
  baseline: number,
): number {
  const target = value(template) ?? baseline;
  if (!template.need || !needs || !content.needs) {
    return target;
  }
  const stages = content.needs[template.need].stages;
  const index = stages.findIndex(({ atMost }) => needs[template.need!] <= atMost);
  if (index <= 0) {
    return target;
  }
  const { atMost: top } = stages[index]!;
  const bottom = stages[index - 1]!.atMost;
  const priorId = stages[index + 1]?.effect;
  const prior = priorId && content.effects?.[priorId];
  const from = (prior ? value(prior) : undefined) ?? baseline;
  const progress = Math.floor(((top - needs[template.need]) * 100) / (top - bottom));
  return from + Math.round(((target - from) * progress) / 100);
}

export function ageNeeds(
  rules: NeedsRules,
  needs: Needs,
  elapsed: number,
  sleeping: boolean,
): void {
  for (const gauge of needGauges) {
    const track = rules[gauge];
    const rate = sleeping ? track.sleeping : track.awake;
    if (rate !== 0) {
      const ticks = Math.min(elapsed, Math.ceil(track.maximum / Math.abs(rate)));
      needs[gauge] = Math.max(0, Math.min(track.maximum, needs[gauge] + ticks * rate));
    }
  }
}

export function recoveryPercent(
  content: ContentRegistry,
  actor: DeepReadonly<Entity>,
  field: "healthRecovery" | "psiRecovery",
): number {
  return (
    actor.effects?.reduce((percent, effect) => {
      const template = content.effects?.[effect.effectId];
      return template
        ? Math.min(
            percent,
            needScaledValue(content, actor.needs, template, (e) => e[field], 100),
          )
        : percent;
    }, 100) ?? 100
  );
}
