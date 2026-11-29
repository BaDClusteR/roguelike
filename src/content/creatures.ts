import type { BrainProfileId, FactionId } from "../sim/core/ids";
import type { BrainProfile, ContentRegistry } from "../sim/templates";

const chase = ["meleeAttack", "chase", "investigate", "wander", "idle"] as const;
const shooter = ["keepDistance", "rangedAttack", ...chase] as const;

export const brains = {
  "brain.rat": { behaviors: ["flee", ...chase], fleeBelow: 0.3 },
  "brain.hunter": { behaviors: chase, fleeBelow: 0 },
  "brain.settler": { behaviors: chase, fleeBelow: 0 },
  "brain.shooter": { behaviors: shooter, fleeBelow: 0, preferredRange: 4 },
  "brain.cyborg": { behaviors: ["rangedAttack", ...chase], fleeBelow: 0 },
} satisfies Record<BrainProfileId, BrainProfile>;

const hero = "faction.courier" satisfies FactionId;
const animals = "faction.animals" satisfies FactionId;
const bandits = "faction.bandits" satisfies FactionId;
const mutants = "faction.mutants" satisfies FactionId;
const settlers = "faction.settlers" satisfies FactionId;
const machines = "faction.machines" satisfies FactionId;

export const relations = {
  [hero]: {
    [animals]: "hostile",
    [bandits]: "hostile",
    [mutants]: "hostile",
    [machines]: "hostile",
  },
  [animals]: { [hero]: "hostile" },
  [bandits]: { [hero]: "hostile" },
  [mutants]: { [hero]: "hostile" },
  [settlers]: { [hero]: "neutral" },
  [machines]: { [hero]: "hostile" },
} satisfies NonNullable<ContentRegistry["relations"]>;

export const creatures = {
  "creature.courier": {
    id: "creature.courier",
    nameKey: "creature.courier.name",
    faction: hero,
    speed: 100,
    sightRadius: 12,
    maxHp: 32,
    stats: { strength: 6, dexterity: 7, intelligence: 5, armor: 0 },
    naturalWeapon: { dice: [1, 4], verbKey: "verb.hit" },
    glyph: { ch: "@" },
  },
  "creature.rat": {
    id: "creature.rat",
    nameKey: "creature.rat.name",
    faction: animals,
    brain: "brain.rat",
    speed: 150,
    sightRadius: 9,
    maxHp: 7,
    stats: { strength: 2, dexterity: 6, intelligence: 2, armor: 0 },
    naturalWeapon: { dice: [1, 3], verbKey: "verb.bite" },
    glyph: { ch: "r" },
  },
  "creature.cat": {
    id: "creature.cat",
    nameKey: "creature.cat.name",
    faction: animals,
    brain: "brain.hunter",
    speed: 180,
    sightRadius: 10,
    maxHp: 14,
    stats: { strength: 6, dexterity: 8, intelligence: 3, armor: 0 },
    naturalWeapon: { dice: [1, 3], verbKey: "verb.scratch" },
    glyph: { ch: "c" },
  },
  "creature.bandit": {
    id: "creature.bandit",
    nameKey: "creature.bandit.name",
    faction: bandits,
    brain: "brain.hunter",
    startingItems: [{ templateId: "item.knife", count: 1 }],
    speed: 100,
    sightRadius: 9,
    maxHp: 16,
    stats: { strength: 6, dexterity: 5, intelligence: 5, armor: 0 },
    naturalWeapon: { dice: [1, 4], verbKey: "verb.hit" },
    glyph: { ch: "b" },
  },
  "creature.mutant": {
    id: "creature.mutant",
    nameKey: "creature.mutant.name",
    faction: mutants,
    brain: "brain.hunter",
    speed: 60,
    sightRadius: 9,
    maxHp: 22,
    stats: { strength: 9, dexterity: 3, intelligence: 3, armor: 0 },
    naturalWeapon: { dice: [1, 5], verbKey: "verb.hit" },
    glyph: { ch: "m" },
  },
  "creature.settler": {
    id: "creature.settler",
    nameKey: "creature.settler.name",
    faction: settlers,
    brain: "brain.settler",
    speed: 100,
    sightRadius: 8,
    maxHp: 12,
    stats: { strength: 5, dexterity: 5, intelligence: 5, armor: 0 },
    naturalWeapon: { dice: [1, 3], verbKey: "verb.hit" },
    glyph: { ch: "s" },
  },
  "creature.banditShooter": {
    id: "creature.banditShooter",
    nameKey: "creature.banditShooter.name",
    faction: bandits,
    brain: "brain.shooter",
    speed: 100,
    sightRadius: 10,
    maxHp: 17,
    stats: { strength: 5, dexterity: 6, intelligence: 5, armor: 0 },
    naturalWeapon: { dice: [1, 3], verbKey: "verb.hit" },
    startingItems: [
      { templateId: "item.pistol", count: 1, loaded: 3 },
      { templateId: "item.ammo", count: 8 },
      { templateId: "item.knife", count: 1 },
    ],
    glyph: { ch: "B" },
  },
  "creature.cyborg": {
    id: "creature.cyborg",
    nameKey: "creature.cyborg.name",
    faction: machines,
    brain: "brain.cyborg",
    speed: 70,
    sightRadius: 10,
    maxHp: 24,
    stats: { strength: 8, dexterity: 6, intelligence: 4, armor: 1 },
    naturalWeapon: { dice: [1, 4], verbKey: "verb.hit" },
    startingItems: [
      { templateId: "item.sawnOff", count: 1, loaded: 2 },
      { templateId: "item.shell", count: 4 },
    ],
    glyph: { ch: "C" },
  },
} as const satisfies ContentRegistry["creatures"];
