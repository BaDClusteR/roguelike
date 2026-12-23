import { COVER_PENALTY } from "./cover";
import { fittedWeapon } from "./fittings";
import { rustPenalties } from "./rust";
import type { Rng } from "../core/rng";
import { actionCost } from "../core/time";
import type { Entity, Stats } from "../state/state";
import type { HitQuality, PerkRule } from "../state/combat";
import type { ContentRegistry, NaturalWeapon, RangedWeapon } from "../templates";
import { creatureTemplate } from "../templates";
import type { DeepReadonly } from "../state/readonly";
import { blastDamage } from "./blast";
import { slotItem } from "./items";
import { canGrip, woundPenalties } from "./wounds";
import { needScaledValue } from "./needs";
import type { BodyZone } from "../state/wounds";

const baseStats = {
  strength: 5,
  dexterity: 5,
  intelligence: 5,
  attention: 5,
  technique: 5,
  armor: 0,
} satisfies Stats;
const fists: NaturalWeapon = { dice: [1, 2], verbKey: "verb.hit" };
export const BASE_CLEAN_CHANCE = 80;
export const GRAZE_BAND = 15;
export const AIM_CLEAN_BONUS = 12;
const AIM_CRITICAL_BONUS = 4;
const EXPOSED_BONUS = 18;

type Fighter = DeepReadonly<
  Pick<
    Entity,
    | "templateId"
    | "stats"
    | "inventory"
    | "equipment"
    | "effects"
    | "progression"
    | "combat"
    | "needs"
  >
>;
export type Weapon = NaturalWeapon | RangedWeapon;
type AccuracyStats = Stats & { readonly hitBonus?: number };
type MeleeStats = Stats & { readonly trainedStrength?: number };

export function permanentStats(content: ContentRegistry, entity: Fighter) {
  const creature = creatureTemplate(content, entity.templateId);
  const stats = {
    ...baseStats,
    ...creature?.stats,
    ...entity.stats,
    speed: creature?.speed ?? 100,
    hitBonus: 0,
    trainedStrength: 0,
  };
  for (const attribute of entity.progression?.allocation ?? []) {
    stats[attribute] += 1;
    if (attribute === "strength") {
      stats.trainedStrength += 1;
    }
  }
  return stats;
}

export function hasPerk(content: ContentRegistry, entity: Fighter, rule: PerkRule): boolean {
  const perk = content.perks?.find((entry) => entry.rule === rule);
  return !!perk && permanentStats(content, entity)[perk.attribute] >= perk.threshold;
}

export function effectiveStats(
  content: ContentRegistry,
  entity: Fighter,
  { ignoreNeeds = false } = {},
) {
  const stats = permanentStats(content, entity);
  const worn = slotItem(entity, "body");
  const armor = worn && content.items?.[worn.templateId];
  if (armor?.kind === "armor") {
    stats.armor += armor.protection;
  }
  if (entity.combat?.morale === "enrage") {
    stats.speed += 25;
    stats.hitBonus += 12;
  }
  for (const effect of entity.effects ?? []) {
    const template = content.effects?.[effect.effectId];
    const modifiers = ignoreNeeds && template?.need ? undefined : template?.modifiers;
    if (template && modifiers) {
      for (const key of Object.keys(modifiers) as (keyof typeof modifiers)[]) {
        stats[key] +=
          needScaledValue(content, entity.needs, template, (e) => e.modifiers?.[key], 0) *
          effect.stacks;
      }
    }
  }
  for (const wound of woundPenalties(content, entity)) {
    stats.hitBonus -= wound.hit ?? 0;
    stats.speed = Math.floor((stats.speed * (wound.speed ?? 100)) / 100);
  }
  stats.speed = Math.max(1, stats.speed);
  return stats;
}

export function maximumHealth(content: ContentRegistry, entity: Fighter): number | undefined {
  const creature = creatureTemplate(content, entity.templateId);
  if (creature?.maxHp === undefined) {
    return;
  }
  const strength = entity.stats?.strength ?? creature.stats?.strength ?? baseStats.strength;
  return Math.max(
    1,
    creature.maxHp +
      2 * (effectiveStats(content, entity, { ignoreNeeds: true }).strength - strength),
  );
}

function meleeBonus({ strength, trainedStrength = 0 }: MeleeStats): number {
  return Math.floor((strength - trainedStrength) / 3) + trainedStrength;
}

export function combatSummary(content: ContentRegistry, entity: Fighter) {
  const stats = effectiveStats(content, entity);
  const held = slotItem(entity, "hand");
  const item = held && content.items?.[held.templateId];
  const ranged = item?.kind === "ranged";
  const weapon =
    ranged && held ? fittedWeapon(content, item.weapon, held) : meleeWeapon(content, entity);
  const explosion = ranged ? content.items?.[item.weapon.ammo]?.explosion : undefined;
  const [count, sides] = weapon.dice;
  const bonus =
    (weapon.damageBonus ?? 0) +
    (ranged ? 0 : meleeBonus(stats) - rustPenalties(content, entity, weapon).damage);
  return {
    accuracy: explosion ? 100 : attackProfile(content, entity, { stats: baseStats }, weapon).clean,
    minDamage: explosion
      ? blastDamage(explosion.damage, explosion.radius, explosion.radius, explosion.edgePercent)
      : Math.max(0, count + bonus),
    maxDamage: explosion?.damage ?? Math.max(0, count * sides + bonus),
    ...stats,
  };
}

export function meleeWeapon(content: ContentRegistry, entity: Fighter): NaturalWeapon {
  const held = slotItem(entity, "hand");
  const item = held && content.items?.[held.templateId];
  return item?.kind === "melee" && canGrip(content, entity, item.weapon)
    ? item.weapon
    : (creatureTemplate(content, entity.templateId)?.naturalWeapon ?? fists);
}

const MIN_PARTITION_WEAPON_WEIGHT = 1000;

export function partitionWeapon(
  content: ContentRegistry,
  entity: Fighter,
): NaturalWeapon | undefined {
  const held = slotItem(entity, "hand");
  const item = held && content.items?.[held.templateId];
  if (
    item?.kind === "melee" &&
    item.weight >= MIN_PARTITION_WEAPON_WEIGHT &&
    canGrip(content, entity, item.weapon)
  ) {
    return item.weapon;
  }
}

export function carryingCapacity(content: ContentRegistry, entity: Fighter): number {
  return Math.max(0, effectiveStats(content, entity).strength * 2500);
}

export function meleeScore(weapon: NaturalWeapon): number {
  const [dice, sides] = weapon.dice;
  return ((dice * (sides + 1)) / 2) * hitChance(baseStats, baseStats, weapon.hitBonus);
}

export function hitChance(attacker: AccuracyStats, defender: Stats, bonus = 0): number {
  return Math.min(
    95,
    Math.max(
      5,
      BASE_CLEAN_CHANCE +
        4 * (attacker.dexterity - defender.dexterity) +
        (attacker.hitBonus ?? 0) +
        bonus,
    ),
  );
}

export function minimumWeaponStrength(
  content: ContentRegistry,
  actor: Fighter,
  weapon: Weapon,
): number {
  return Math.max(0, (weapon.minStrength ?? 0) - (hasPerk(content, actor, "firmGrip") ? 2 : 0));
}

export function strengthShortfall(
  content: ContentRegistry,
  actor: Fighter,
  weapon: Weapon,
): number {
  return Math.max(
    0,
    minimumWeaponStrength(content, actor, weapon) - effectiveStats(content, actor).strength,
  );
}

export function weaponCost(
  content: ContentRegistry,
  actor: Fighter,
  weapon: Weapon,
  action: "attack" | "aim" | "reload",
): number {
  if (action === "aim") {
    return Math.ceil((weapon.aimCost ?? 100) / (hasPerk(content, actor, "snapAim") ? 2 : 1));
  }
  if (action === "reload") {
    return "range" in weapon
      ? Math.ceil(weapon.reloadCost / (hasPerk(content, actor, "quickHands") ? 2 : 1))
      : 0;
  }
  const base =
    "range" in weapon
      ? weapon.fireCost + (hasPerk(content, actor, "firmGrip") ? 0 : (weapon.recoilCost ?? 0))
      : (weapon.attackCost ?? 100);
  return base + strengthShortfall(content, actor, weapon) * 15;
}

export function reloadStepCost(
  content: ContentRegistry,
  actor: Fighter,
  weapon: RangedWeapon,
  finishing = false,
): number {
  const cost = weaponCost(content, actor, weapon, "reload");
  if (weapon.reloadMode !== "staged") {
    return cost;
  }
  const first = Math.ceil(cost / 2);
  return finishing ? Math.max(1, cost - first) : first;
}

export function reloadTicks(
  content: ContentRegistry,
  actor: Fighter,
  weapon: RangedWeapon,
  finishing = false,
): number {
  return actionCost(
    "reload",
    effectiveStats(content, actor).speed,
    reloadStepCost(content, actor, weapon, finishing),
  );
}

export function shotsPerAction(weapon: RangedWeapon, loaded: number): number {
  return Math.min(loaded, weapon.burst ?? 1);
}

export function effectiveRange(attacker: Stats, weapon: RangedWeapon, stacks = 0): number {
  return Math.min(
    weapon.range,
    Math.max(1, (weapon.effectiveRange ?? 2) + Math.floor((attacker.dexterity - 5) / 3) + stacks),
  );
}

/**
 * Past the range of the weapon a shot still flies, but hits only by chance. Farther than twice the
 * range nobody shoots at all.
 */
export const FAR_SHOT = { clean: 2, graze: 1, limit: 2 } as const;

export function farShotLimit(weapon: RangedWeapon): number {
  return weapon.range * FAR_SHOT.limit;
}

/** The farthest shot at a part of the body. */
export function aimedRange(weapon: RangedWeapon): number {
  return weapon.aimedRange ?? weapon.effectiveRange ?? 2;
}

export function rangePenalty(distance: number, reach: number): number {
  return 8 * Math.max(0, distance - reach);
}

export interface AttackProfile {
  readonly critical: number;
  readonly clean: number;
  readonly graze: number;
  readonly miss: number;
  readonly modifier: number;
  readonly reach: number;
}

export const DARK_TARGET_PENALTY = 30;

export function zoneArmor(content: ContentRegistry, defender: Fighter, zone?: BodyZone): number {
  const armor = effectiveStats(content, defender).armor + (zone?.armor ?? 0);
  const item = slotItem(defender, "body");
  const template = item && content.items?.[item.templateId];
  return zone && template?.kind === "armor" && template.covers && !template.covers.includes(zone.id)
    ? armor - template.protection
    : armor;
}

export function attackProfile(
  content: ContentRegistry,
  actor: Fighter,
  defender: Fighter & { readonly id?: number },
  weapon: Weapon,
  distance = 1,
  zone?: BodyZone,
  obscured = false,
  covered = false,
): AttackProfile {
  const attacker = effectiveStats(content, actor);
  const target = effectiveStats(content, defender);
  const aim = actor.combat?.aim;
  const stacks = aim && aim.target === defender.id ? aim.stacks : 0;
  const reach = "range" in weapon ? effectiveRange(attacker, weapon, stacks) : 1;
  const rust = rustPenalties(content, actor, weapon);
  const vulnerability =
    (defender.combat?.exposed ? EXPOSED_BONUS : 0) +
    (defender.combat?.morale === "enrage" ? 12 : 0);
  const clean = hitChance(
    attacker,
    target,
    (weapon.hitBonus ?? 0) +
      stacks * AIM_CLEAN_BONUS +
      vulnerability -
      rangePenalty(distance, reach) -
      8 * strengthShortfall(content, actor, weapon) -
      rust.hit -
      Math.max(0, (zone?.aimPenalty ?? 0) - stacks * 5) -
      (obscured ? DARK_TARGET_PENALTY : 0) -
      (covered ? COVER_PENALTY : 0),
  );
  const critical = Math.min(
    clean,
    (weapon.critical ?? 0) +
      Math.max(0, Math.floor((attacker.dexterity - 5) / 2)) +
      stacks * (AIM_CRITICAL_BONUS + (hasPerk(content, actor, "coldCalculation") ? 4 : 0)),
  );
  const graze = Math.min(100 - clean, GRAZE_BAND);
  const modifier =
    ("range" in weapon ? 0 : meleeBonus(attacker)) +
    (weapon.damageBonus ?? 0) -
    rust.damage -
    zoneArmor(content, defender, zone);
  if ("range" in weapon && distance > weapon.range) {
    const far = Math.min(clean, FAR_SHOT.clean);
    const grazed = Math.min(100 - far, FAR_SHOT.graze);
    return { clean: far, critical: 0, graze: grazed, miss: 100 - far - grazed, modifier, reach };
  }
  return { clean, critical, graze, miss: 100 - clean - graze, modifier, reach };
}

export function rollAttack(
  profile: AttackProfile,
  weapon: Weapon,
  rng: Rng,
  modifier: () => number = () => profile.modifier,
): {
  readonly roll: number;
  readonly quality: HitQuality | "miss";
  readonly damage: number;
} {
  const roll = rng.int(1, 100);
  if (roll > profile.clean + profile.graze) {
    return { roll, quality: "miss", damage: 0 };
  }
  const quality = roll <= profile.critical ? "critical" : roll <= profile.clean ? "clean" : "graze";
  const [count, sides] = weapon.dice;
  const base = quality === "critical" ? count * sides : rng.roll(count, sides);
  const damage = Math.max(0, base + modifier());
  return { roll, quality, damage: quality === "graze" ? Math.ceil(damage / 2) : damage };
}

export function duelExpectations(content: ContentRegistry) {
  return (content.duels ?? []).flatMap((duel) => {
    const actor = { templateId: duel.attacker };
    const defender = { templateId: duel.defender };
    const item = duel.weapon && content.items?.[duel.weapon];
    const weapon =
      item && (item.kind === "melee" || item.kind === "ranged")
        ? item.weapon
        : meleeWeapon(content, actor);
    const hp = maximumHealth(content, defender);
    if (hp === undefined) {
      return [];
    }
    return [
      {
        ...duel,
        expected: expectedCleanHits(hp, weapon, attackProfile(content, actor, defender, weapon)),
      },
    ];
  });
}

function expectedCleanHits(hp: number, weapon: Weapon, profile: AttackProfile): number {
  const [count, sides] = weapon.dice;
  let dice = [1];
  for (let die = 0; die < count; die += 1) {
    const next = new Array<number>(dice.length + sides).fill(0);
    dice.forEach((probability, total) => {
      for (let face = 1; face <= sides; face += 1) {
        next[total + face] = next[total + face]! + probability / sides;
      }
    });
    dice = next;
  }
  const critical = profile.critical / profile.clean;
  const damage = new Map<number, number>();
  const add = (roll: number, probability: number) => {
    const amount = Math.max(0, roll + profile.modifier);
    damage.set(amount, (damage.get(amount) ?? 0) + probability);
  };
  dice.forEach((probability, total) => add(total, (1 - critical) * probability));
  add(count * sides, critical);
  const productive = [...damage].filter(([amount, probability]) => amount > 0 && probability > 0);
  const chance = productive.reduce((sum, [, probability]) => sum + probability, 0);
  if (chance === 0) {
    return Infinity;
  }
  // A zero-damage hit repeats the same state. Positive hits only lead to smaller health totals.
  const expectation = [0];
  for (let health = 1; health <= hp; health += 1) {
    const rest = productive.reduce(
      (sum, [amount, probability]) =>
        sum + probability * expectation[Math.max(0, health - amount)]!,
      0,
    );
    expectation.push((1 + rest) / chance);
  }
  return expectation[hp]!;
}

export function victoryShare(content: ContentRegistry, templateId: Entity["templateId"]): number {
  return Math.ceil((creatureTemplate(content, templateId)?.xp ?? 0) / 2);
}
