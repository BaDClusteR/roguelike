import type { GameEvent } from "../events/event";
import { effectiveStats, maximumHealth } from "../rules/combat";
import { levelFor, progressionSummary, skillPointsAt } from "../rules/progression";
import { syncVitals } from "../state/actor";
import { isAttribute } from "../state/progression";
import type { Attribute } from "../state/progression";
import type { Entity } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { RejectedCommand } from "./command";

export function giveXp(
  content: ContentRegistry,
  actor: Entity,
  at: number,
  amount: number,
): GameEvent[] {
  const rules = content.progression;
  const progress = actor.progression;
  if (!rules || !progress || !Number.isSafeInteger(amount) || amount < 1) {
    return [];
  }
  const gained = Math.min(amount, Number.MAX_SAFE_INTEGER - progress.xp);
  if (gained === 0) {
    return [];
  }
  const before = levelFor(rules, progress.xp);
  progress.xp += gained;
  const current = levelFor(rules, progress.xp);
  const events: GameEvent[] = [{ type: "xpGained", actor: actor.id, at, amount: gained }];
  for (let level = before + 1; level <= current; level += 1) {
    events.push({ type: "levelUp", actor: actor.id, at, level, points: rules.pointsPerLevel });
  }
  return events;
}

export function setLevel(
  content: ContentRegistry,
  actor: Entity,
  at: number,
  level: number,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  const rules = content.progression;
  const progress = actor.progression;
  if (!rules || !progress) {
    return { ok: false, reason: "command.noProgression" };
  }
  const threshold = rules.thresholds[level - 1];
  if (!Number.isSafeInteger(level) || threshold === undefined) {
    return { ok: false, reason: "command.invalidLevel" };
  }
  const before = levelFor(rules, progress.xp);
  if (level < before) {
    progress.xp = threshold;
    progress.allocation.length = Math.min(progress.allocation.length, skillPointsAt(rules, level));
    syncVitals(content, actor);
  }
  return { ok: true, events: giveXp(content, actor, at, threshold - progress.xp) };
}

export function spendSkillPoint(
  content: ContentRegistry,
  actor: Entity,
  at: number,
  attribute: Attribute,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  const rules = content.progression;
  const progress = actor.progression;
  if (!rules || !progress) {
    return { ok: false, reason: "command.noProgression" };
  }
  if (!isAttribute(attribute)) {
    return { ok: false, reason: "command.invalidAttribute" };
  }
  if (progressionSummary(rules, progress).unspent <= 0) {
    return { ok: false, reason: "command.noSkillPoints" };
  }
  const before = maximumHealth(content, actor);
  progress.allocation.push(attribute);
  const after = maximumHealth(content, actor);
  if (actor.health && before !== undefined && after !== undefined) {
    actor.health.hp += after - before;
  }
  syncVitals(content, actor);
  const value = effectiveStats(content, actor)[attribute];
  return {
    ok: true,
    events: [{ type: "skillPointSpent", actor: actor.id, at, attribute, value }],
  };
}
