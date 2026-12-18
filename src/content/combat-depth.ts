import type { ContentRegistry, Perk } from "../sim/templates";

export const perks = [
  { attribute: "strength", threshold: 7, rule: "heavyHand", nameKey: "perk.heavyHand" },
  { attribute: "strength", threshold: 11, rule: "firmGrip", nameKey: "perk.firmGrip" },
  { attribute: "strength", threshold: 18, rule: "forceDoor", nameKey: "perk.forceDoor" },
  { attribute: "dexterity", threshold: 7, rule: "quickHands", nameKey: "perk.quickHands" },
  { attribute: "dexterity", threshold: 9, rule: "snapAim", nameKey: "perk.snapAim" },
  { attribute: "dexterity", threshold: 11, rule: "sidestep", nameKey: "perk.sidestep" },
  { attribute: "intelligence", threshold: 7, rule: "trainedEye", nameKey: "perk.trainedEye" },
  {
    attribute: "intelligence",
    threshold: 9,
    rule: "coldCalculation",
    nameKey: "perk.coldCalculation",
  },
  { attribute: "intelligence", threshold: 11, rule: "efficientPsi", nameKey: "perk.efficientPsi" },
] as const satisfies readonly Perk[];

export const duels = [
  { attacker: "creature.courier", defender: "creature.rat", minimum: 1, maximum: 3 },
  {
    attacker: "creature.courier",
    defender: "creature.cat",
    weapon: "item.knife",
    minimum: 1,
    maximum: 3,
  },
  {
    attacker: "creature.courier",
    defender: "creature.bandit",
    weapon: "item.pistol",
    minimum: 1,
    maximum: 3,
  },
  {
    attacker: "creature.courier",
    defender: "creature.mutant",
    weapon: "item.pipe",
    minimum: 1,
    maximum: 3,
  },
  {
    attacker: "creature.courier",
    defender: "creature.cyborg",
    weapon: "item.sawnOff",
    minimum: 1,
    maximum: 3,
  },
  { attacker: "creature.rat", defender: "creature.courier", minimum: 3, maximum: 5 },
  { attacker: "creature.cat", defender: "creature.courier", minimum: 3, maximum: 5 },
  {
    attacker: "creature.bandit",
    defender: "creature.courier",
    weapon: "item.knife",
    minimum: 3,
    maximum: 5,
  },
  {
    attacker: "creature.banditShooter",
    defender: "creature.courier",
    weapon: "item.pistol",
    minimum: 3,
    maximum: 5,
  },
  { attacker: "creature.mutant", defender: "creature.courier", minimum: 3, maximum: 5 },
  {
    attacker: "creature.cyborg",
    defender: "creature.courier",
    weapon: "item.sawnOff",
    minimum: 3,
    maximum: 5,
  },
] as const satisfies NonNullable<ContentRegistry["duels"]>;
