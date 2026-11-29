import type { Command } from "../commands/command";
import { createGame } from "../game";
import type { ItemInstance } from "../state/items";
import type { ContentRegistry } from "../templates";
import { asciiStart, testContent } from "./scenario";

export const rangedContent = {
  ...testContent,
  creatures: {
    ...testContent.creatures,
    "creature.player": {
      id: "creature.player",
      speed: 100,
      maxHp: 100,
      sightRadius: 8,
      faction: "faction.player",
    },
    "creature.normal": { id: "creature.normal", speed: 100, maxHp: 40 },
    "creature.fast": {
      id: "creature.fast",
      speed: 100,
      maxHp: 40,
      sightRadius: 8,
      faction: "faction.enemy",
      brain: "brain.ranged",
    },
  },
  brains: {
    "brain.ranged": {
      behaviors: ["keepDistance", "rangedAttack", "meleeAttack", "chase", "investigate", "idle"],
      fleeBelow: 0,
      preferredRange: 3,
    },
  },
  relations: { "faction.enemy": { "faction.player": "hostile" } },
  items: {
    "item.round": {
      id: "item.round",
      kind: "misc",
      stackable: true,
      weight: 10,
      nameKey: "round",
      descriptionKey: "round",
      glyph: { ch: "=" },
    },
    "item.shell": {
      id: "item.shell",
      kind: "misc",
      stackable: true,
      weight: 40,
      nameKey: "shell",
      descriptionKey: "shell",
      glyph: { ch: "=" },
    },
    "item.gun": {
      id: "item.gun",
      kind: "ranged",
      stackable: false,
      weight: 1000,
      nameKey: "gun",
      descriptionKey: "gun",
      glyph: { ch: ")" },
      weapon: {
        capacity: 3,
        range: 5,
        ammo: "item.round",
        dice: [1, 6],
        hitBonus: 10,
        verbKey: "verb.shoot",
        fireCost: 75,
        reloadCost: 220,
      },
    },
  },
} as const satisfies ContentRegistry;

interface GunFixture {
  readonly loaded?: number;
  readonly reserve?: number;
  readonly shells?: number;
}

export function rangedScenario(
  map: readonly string[],
  {
    player = {},
    shooter = {},
    seed = "ranged",
  }: {
    player?: GunFixture;
    shooter?: GunFixture;
    seed?: string;
  } = {},
) {
  const start = asciiStart(map);
  const hero = start.location.entities[1]!;
  const npc = Object.values(start.location.entities).find(
    (entity) => entity.templateId === "creature.fast",
  );
  for (const [index, entity, options] of [
    [20, hero, player],
    [30, npc, shooter],
  ] as const) {
    if (!entity) {
      continue;
    }
    const items: ItemInstance[] = [];
    entity.inventory = { items };
    items.push({ id: index, templateId: "item.gun", count: 1, loaded: options.loaded ?? 0 });
    if (options.reserve) {
      items.push({ id: index + 1, templateId: "item.round", count: options.reserve });
    }
    if (options.shells) {
      items.push({ id: index + 2, templateId: "item.shell", count: options.shells });
    }
    entity.equipment = { hand: index };
  }
  const game = createGame({ content: rangedContent, start, seed });
  return {
    game,
    run(command: Command) {
      const result = game.execute(command);
      if (!result.ok) {
        throw new Error(result.reason);
      }
      return result.events;
    },
  };
}
