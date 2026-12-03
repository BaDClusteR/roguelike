import type { ContentRegistry } from "../sim/templates";
import { TICKS_PER_SECOND } from "../sim/core/time";

export const effects = {
  "effect.stun": {
    nameKey: "effect.stun.name",
    duration: 150,
    kind: "debuff",
    modifiers: { speed: -40 },
    stacking: { kind: "refresh" },
    interruptsPreparation: true,
  },
  "effect.poison": {
    nameKey: "effect.poison.name",
    descriptionKey: "effect.poison.description",
    kind: "debuff",
    duration: 400,
    periodic: { interval: 100, damage: 1 },
    stacking: { kind: "stack", max: 3 },
  },
  "effect.haste": {
    nameKey: "effect.haste.name",
    descriptionKey: "effect.haste.description",
    kind: "buff",
    duration: 750,
    modifiers: { speed: 120 },
    stacking: { kind: "refresh" },
    after: "effect.fatigue",
  },
  "effect.fatigue": {
    nameKey: "effect.fatigue.name",
    descriptionKey: "effect.fatigue.description",
    kind: "debuff",
    duration: 350,
    modifiers: { speed: -30 },
    stacking: { kind: "refresh" },
  },
  "effect.focus": {
    nameKey: "effect.focus.name",
    descriptionKey: "effect.focus.description",
    kind: "buff",
    duration: 550,
    modifiers: { hitBonus: 20 },
    stacking: { kind: "refresh" },
  },
} as const satisfies NonNullable<ContentRegistry["effects"]>;

export const psiAbilities = {
  "psi.divert": {
    nameKey: "psi.divert.name",
    aim: { kind: "actor", range: 7 },
    cost: 5,
    time: 80,
    effects: [],
    diversion: { search: 4, ticks: 5 * TICKS_PER_SECOND },
  },
  "psi.push": {
    nameKey: "psi.push.name",
    aim: { kind: "actor", range: 5 },
    cost: 6,
    time: 100,
    effects: [
      { type: "push", force: 40 },
      { type: "damage", amount: 4 },
    ],
  },
  "psi.focus": {
    nameKey: "psi.focus.name",
    aim: { kind: "self" },
    cost: 4,
    time: 60,
    effects: [{ type: "effect", effectId: "effect.focus" }],
  },
} as const satisfies NonNullable<ContentRegistry["psiAbilities"]>;
