import type { Command } from "../commands/command";
import { createGame } from "../game";
import type { ContentRegistry } from "../templates";
import { asciiStart, testContent } from "./scenario";

export const effectContent = {
  ...testContent,
  creatures: {
    ...testContent.creatures,
    "creature.player": {
      id: "creature.player",
      speed: 100,
      maxHp: 30,
      sightRadius: 8,
      psiAbilities: ["psi.push", "psi.focus", "psi.cell"],
      faction: "faction.player",
    },
    "creature.normal": { id: "creature.normal", speed: 100, maxHp: 20 },
    "creature.fast": {
      id: "creature.fast",
      speed: 150,
      maxHp: 20,
      sightRadius: 8,
      faction: "faction.enemy",
      brain: "brain.stimulant",
      startingItems: [{ templateId: "item.stim", count: 1 }],
      naturalWeapon: {
        dice: [1, 2],
        verbKey: "verb.bite",
        onHit: { effectId: "effect.poison", chance: 100 },
      },
    },
  },
  relations: { "faction.enemy": { "faction.player": "hostile" } },
  brains: {
    "brain.stimulant": { behaviors: ["useItem", "meleeAttack", "chase", "idle"], fleeBelow: 0 },
  },
  effects: {
    "effect.poison": {
      nameKey: "poison",
      kind: "debuff",
      duration: 300,
      periodic: { interval: 100, damage: 2 },
      stacking: { kind: "stack", max: 2 },
    },
    "effect.haste": {
      nameKey: "haste",
      kind: "buff",
      duration: 200,
      modifiers: { speed: 100 },
      stacking: { kind: "refresh" },
      after: "effect.fatigue",
    },
    "effect.fatigue": {
      nameKey: "fatigue",
      kind: "debuff",
      duration: 150,
      modifiers: { speed: -50 },
      stacking: { kind: "refresh" },
    },
    "effect.focus": {
      nameKey: "focus",
      kind: "buff",
      duration: 300,
      modifiers: { hitBonus: 20 },
      stacking: { kind: "refresh" },
    },
  },
  psiAbilities: {
    "psi.focus": {
      nameKey: "focus",
      aim: { kind: "self" },
      cost: 4,
      time: 50,
      effects: [{ type: "effect", effectId: "effect.focus" }],
    },
    "psi.push": {
      nameKey: "push",
      aim: { kind: "actor", range: 5 },
      cost: 6,
      time: 100,
      effects: [
        { type: "push", force: 40 },
        { type: "damage", amount: 4 },
      ],
    },
    "psi.cell": {
      nameKey: "cell",
      aim: { kind: "cell", range: 5 },
      cost: 3,
      time: 60,
      effects: [{ type: "damage", amount: 2 }],
    },
  },
  items: {
    "item.kit": {
      id: "item.kit",
      nameKey: "kit",
      descriptionKey: "kit",
      kind: "misc",
      weight: 100,
      stackable: true,
      glyph: { ch: "!" },
      use: { time: 100, effects: [{ type: "heal", amount: 10 }] },
    },
    "item.stim": {
      id: "item.stim",
      nameKey: "stim",
      descriptionKey: "stim",
      kind: "misc",
      weight: 10,
      stackable: true,
      glyph: { ch: "!" },
      use: { time: 100, inCombat: true, effects: [{ type: "effect", effectId: "effect.haste" }] },
    },
  },
} as const satisfies ContentRegistry;

export function effectsScenario(map: readonly string[], seed = "effects", speed = 100) {
  const content: ContentRegistry = {
    ...effectContent,
    creatures: {
      ...effectContent.creatures,
      "creature.player": { ...effectContent.creatures["creature.player"], speed },
    },
  };
  const game = createGame({ content, seed, start: asciiStart(map), allowDevCommands: true });
  return {
    content,
    game,
    hero: () => game.state.location.entities[1]!,
    run(command: Command) {
      const result = game.execute(command);
      if (!result.ok) {
        throw new Error(result.reason);
      }
      return result.events;
    },
  };
}
