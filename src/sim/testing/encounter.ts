import type { CreateGameOptions } from "../game";
import { createGame } from "../game";
import type { GameStart } from "../state/create-state";
import type { ContentRegistry, CreatureTemplate } from "../templates";
import { asciiStart, testContent, testLegend } from "./scenario";

const hunter = {
  faction: "faction.hostile",
  brain: "brain.hunter",
  maxHp: 10,
  sightRadius: 12,
  naturalWeapon: { dice: [1, 2], verbKey: "verb.hit" },
} as const;

export const combatContent: ContentRegistry = {
  ...testContent,
  creatures: {
    "creature.player": {
      id: "creature.player",
      speed: 100,
      maxHp: 40,
      sightRadius: 12,
      faction: "faction.player",
      naturalWeapon: hunter.naturalWeapon,
    },
    "creature.hunter": { ...hunter, id: "creature.hunter", speed: 100 },
    "creature.fast": { ...hunter, id: "creature.fast", speed: 180 },
    "creature.slow": { ...hunter, id: "creature.slow", speed: 60 },
    "creature.fleeing": { ...hunter, id: "creature.fleeing", speed: 150, brain: "brain.fleeing" },
    "creature.neutral": {
      ...hunter,
      id: "creature.neutral",
      speed: 100,
      faction: "faction.neutral",
    },
    "creature.rival": { id: "creature.rival", speed: 100, maxHp: 10, faction: "faction.rival" },
  },
  brains: {
    "brain.hunter": {
      behaviors: ["meleeAttack", "chase", "investigate", "wander", "idle"],
      fleeBelow: 0,
    },
    "brain.fleeing": {
      behaviors: ["flee", "meleeAttack", "chase", "investigate", "wander", "idle"],
      fleeBelow: 0.3,
    },
  },
  relations: {
    "faction.player": { "faction.hostile": "hostile" },
    "faction.hostile": { "faction.player": "hostile", "faction.rival": "hostile" },
  },
};

export function encounterStart(map: readonly string[]): GameStart {
  return asciiStart(map, {
    ...testLegend,
    H: { tile: 0, creature: "creature.hunter" },
    R: { tile: 0, creature: "creature.fleeing" },
    T: { tile: 0, creature: "creature.neutral" },
    V: { tile: 0, creature: "creature.rival" },
  });
}

interface EncounterOptions extends Partial<Omit<CreateGameOptions, "start">> {
  readonly edit?: (start: GameStart) => void;
}

export function encounter(map: readonly string[], { edit, ...options }: EncounterOptions = {}) {
  const start = encounterStart(map);
  edit?.(start);
  return createGame({ content: combatContent, seed: "encounter", ...options, start });
}

export function withPlayerHealth(maxHp: number): ContentRegistry {
  const player = combatContent.creatures["creature.player"] as CreatureTemplate;
  return {
    ...combatContent,
    creatures: { ...combatContent.creatures, "creature.player": { ...player, maxHp } },
  };
}
