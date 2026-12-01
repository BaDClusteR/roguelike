import type { DeepReadonly } from "../state/readonly";
import type { Progression, ProgressionRules } from "../state/progression";

export function levelFor(rules: ProgressionRules, xp: number): number {
  const next = rules.thresholds.findIndex((threshold) => threshold > xp);
  return next < 0 ? rules.thresholds.length : next;
}

export function skillPointsAt(rules: ProgressionRules, level: number): number {
  return (level - 1) * rules.pointsPerLevel;
}

export function progressionSummary(rules: ProgressionRules, progress: DeepReadonly<Progression>) {
  const { xp } = progress;
  const level = levelFor(rules, xp);
  return {
    level,
    xp,
    threshold: rules.thresholds[level - 1] ?? 0,
    next: rules.thresholds[level],
    unspent: skillPointsAt(rules, level) - progress.allocation.length,
  };
}
