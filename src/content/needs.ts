import { TICKS_PER_MINUTE } from "../sim/core/time";
import type { NeedsRules } from "../sim/rules/needs";
import type { ContentRegistry } from "../sim/templates";

const hour = 60 * TICKS_PER_MINUTE;
const day = 24 * hour;
const satiety = 2 * hour;
export const cannedFoodSatiety = 15 * satiety;

export const needs = {
  depletionCanKill: true,
  previousMaximum: { satiety: 28 * day, rest: 4 * day },
  satiety: {
    maximum: 72 * satiety,
    awake: -2,
    sleeping: -1,
    stages: [
      { atMost: 0, effect: "effect.starving", statusKey: "ui.needs.starving" },
      { atMost: 24 * satiety, effect: "effect.emaciated", statusKey: "effect.hungry.name" },
      { atMost: 57 * satiety, effect: "effect.hungry", statusKey: "ui.needs.lightHunger" },
    ],
  },
  rest: {
    maximum: 65 * hour,
    awake: -1,
    sleeping: 10,
    stages: [
      { atMost: 0, effect: "effect.exhausted" },
      { atMost: 8 * hour, effect: "effect.drowsy", statusKey: "effect.fatigue.name" },
      { atMost: 27 * hour, effect: "effect.tired", statusKey: "ui.needs.lightFatigue" },
    ],
  },
} as const satisfies NeedsRules;

const condition = {
  duration: Number.MAX_SAFE_INTEGER,
  kind: "debuff",
  stacking: { kind: "refresh" },
} as const;

export const needEffects = {
  "effect.hungry": {
    ...condition,
    need: "satiety",
    healthRecovery: 85,
    nameKey: "effect.hungry.name",
    descriptionKey: "effect.hungry.description",
  },
  "effect.emaciated": {
    ...condition,
    need: "satiety",
    healthRecovery: 0,
    modifiers: { strength: -3 },
    nameKey: "effect.emaciated.name",
    descriptionKey: "effect.emaciated.description",
  },
  "effect.starving": {
    ...condition,
    need: "satiety",
    healthRecovery: 0,
    modifiers: { strength: -3 },
    periodic: { interval: hour, damage: 2 },
    nameKey: "effect.starving.name",
    descriptionKey: "effect.starving.description",
  },
  "effect.tired": {
    ...condition,
    need: "rest",
    psiRecovery: 75,
    healthRecovery: 85,
    modifiers: { hitBonus: -5, speed: -8 },
    nameKey: "effect.tired.name",
    descriptionKey: "effect.tired.description",
  },
  "effect.drowsy": {
    ...condition,
    need: "rest",
    psiRecovery: 40,
    healthRecovery: 0,
    modifiers: { hitBonus: -12, speed: -24 },
    nameKey: "effect.drowsy.name",
    descriptionKey: "effect.drowsy.description",
  },
  "effect.exhausted": {
    ...condition,
    need: "rest",
    psiRecovery: 40,
    healthRecovery: 0,
    modifiers: { hitBonus: -12, speed: -24 },
    periodic: { interval: 2 * hour, damage: 1 },
    nameKey: "effect.exhausted.name",
    descriptionKey: "effect.exhausted.description",
  },
} as const satisfies NonNullable<ContentRegistry["effects"]>;
