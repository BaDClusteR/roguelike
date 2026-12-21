import type { ItemInstance } from "../state/items";
import type { ContentRegistry, NaturalWeapon, RangedWeapon } from "../templates";
import { slotItem } from "./items";

/*
 * The world is cold and wet, so iron grows old in it: a hidden age from 0, as from the factory, to
 * 100. Weapons in the bag of the hero do not age, they come old from where they have lain.
 */

export const MAX_AGE = 100;
/** A gun this old does not shoot at all. */
export const SEIZED_AGE = 90;
/** Whoever has come with a gun still keeps it in working order. */
export const CARRIED_AGE = 70;
const FIRST_RUST = 20;

type Aged = Pick<ItemInstance, "age"> | undefined;

export const ageOf = (item: Aged): number => item?.age ?? 0;
export const isSeized = (item: Aged): boolean => ageOf(item) >= SEIZED_AGE;

/** How far the rust has gone, for pictures and words. */
export function rustStage(age: number): 0 | 1 | 2 | 3 {
  return age < FIRST_RUST ? 0 : age < 50 ? 1 : age < SEIZED_AGE ? 2 : 3;
}

/** How the years show on iron in words: new, a little rusty, rusty, all in rust, scrap. */
export function wearStage(age: number): 0 | 1 | 2 | 3 | 4 {
  return age < FIRST_RUST ? 0 : age < 50 ? 1 : age < 70 ? 2 : age < SEIZED_AGE ? 3 : 4;
}

/** The chance of every round to stay silent, in percent. */
export function misfireChance(age: number): number {
  return age < FIRST_RUST ? 0 : Math.ceil((age - FIRST_RUST) / 2);
}

/** Rust spoils the sights and the barrel of a gun, and the edge of a blade. */
export function rustPenalties(
  content: ContentRegistry,
  actor: Parameters<typeof slotItem>[0],
  weapon: NaturalWeapon | RangedWeapon,
): { readonly hit: number; readonly damage: number } {
  const held = slotItem(actor, "hand");
  const template = held && content.items?.[held.templateId];
  // A fitted gun is a copy of its weapon, but it keeps the same dice.
  const age =
    template && "weapon" in template && template.weapon.dice === weapon.dice ? ageOf(held) : 0;
  const worn = Math.max(0, age - FIRST_RUST);
  return "range" in weapon
    ? { hit: Math.floor(worn / 5), damage: 0 }
    : { hit: 0, damage: Math.floor(worn / 25) };
}

/** Iron always finds a use: even a gun that is past shooting goes for scrap. */
export function agedValue(base: number, item: Aged): number {
  const age = ageOf(item);
  const share = age >= SEIZED_AGE ? 6 : 100 - Math.round(age * 0.8);
  return Math.max(1, Math.round((base * share) / 100));
}

/** The oldest iron a pair of hands still brings back to life. */
export const cleaningLimit = (technique: number): number => Math.min(89, 45 + technique * 5);

export function cleanedAge(age: number, technique: number): number {
  const share = Math.min(90, 35 + technique * 5);
  return Math.floor((age * (100 - share)) / 100);
}
