import type { Rng } from "../core/rng";
import type { Entity, Stats } from "../state/state";
import type { ContentRegistry, NaturalWeapon, RangedWeapon } from "../templates";
import { creatureTemplate } from "../templates";
import type { DeepReadonly } from "../state/readonly";
import { slotItem } from "./items";

const baseStats: Stats = { strength: 5, dexterity: 5, intelligence: 5, armor: 0 };
const fists: NaturalWeapon = { dice: [1, 2], verbKey: "verb.hit" };

type Fighter = DeepReadonly<Pick<Entity, "templateId" | "stats" | "inventory" | "equipment">>;

export function effectiveStats(content: ContentRegistry, entity: Fighter): Stats {
  const stats = {
    ...baseStats,
    ...creatureTemplate(content, entity.templateId)?.stats,
    ...entity.stats,
  };
  const worn = slotItem(entity, "body");
  const armor = worn && content.items?.[worn.templateId];
  return armor?.kind === "armor" ? { ...stats, armor: stats.armor + armor.protection } : stats;
}

export function meleeWeapon(content: ContentRegistry, entity: Fighter): NaturalWeapon {
  const held = slotItem(entity, "hand");
  const item = held && content.items?.[held.templateId];
  return item?.kind === "melee"
    ? item.weapon
    : (creatureTemplate(content, entity.templateId)?.naturalWeapon ?? fists);
}

export function carryingCapacity(content: ContentRegistry, entity: Fighter): number {
  return Math.max(0, effectiveStats(content, entity).strength * 2500);
}

export function meleeScore(weapon: NaturalWeapon): number {
  const [dice, sides] = weapon.dice;
  return ((dice * (sides + 1)) / 2) * hitChance(baseStats, baseStats, weapon.hitBonus);
}

export function hitChance(attacker: Stats, defender: Stats, bonus = 0): number {
  return Math.min(95, Math.max(5, 70 + 5 * (attacker.dexterity - defender.dexterity) + bonus));
}

export function resolveMelee(
  attacker: Stats,
  defender: Stats,
  weapon: NaturalWeapon,
  rng: Rng,
  trace?: (roll: number, chance: number, damage: number | undefined) => void,
): number | undefined {
  return rollAttack(
    hitChance(attacker, defender, weapon.hitBonus),
    weapon.dice,
    Math.floor(attacker.strength / 3) - defender.armor,
    rng,
    trace,
  );
}

export function rangePenalty(distance: number): number {
  return 8 * Math.max(0, distance - 1);
}

export function rangedHitChance(
  attacker: Stats,
  defender: Stats,
  weapon: RangedWeapon,
  distance: number,
): number {
  return hitChance(attacker, defender, (weapon.hitBonus ?? 0) - rangePenalty(distance));
}

export function resolveShot(
  attacker: Stats,
  defender: Stats,
  weapon: RangedWeapon,
  distance: number,
  rng: Rng,
  trace?: (roll: number, chance: number, damage: number | undefined) => void,
): number | undefined {
  return rollAttack(
    rangedHitChance(attacker, defender, weapon, distance),
    weapon.dice,
    -defender.armor,
    rng,
    trace,
  );
}

function rollAttack(
  chance: number,
  dice: NaturalWeapon["dice"],
  modifier: number,
  rng: Rng,
  trace?: (roll: number, chance: number, damage: number | undefined) => void,
): number | undefined {
  const roll = rng.int(1, 100);
  if (roll > chance) {
    trace?.(roll, chance, undefined);
    return;
  }
  const damage = Math.max(0, rng.roll(...dice) + modifier);
  trace?.(roll, chance, damage);
  return damage;
}
