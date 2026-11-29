import type { BrainProfileId, FactionId, TemplateId } from "./core/ids";
import type { Stats } from "./state/state";
import type { ItemStack, ItemTemplateId } from "./state/items";

export interface Glyph {
  readonly ch: string;
  readonly fg?: string;
}

export interface TileTemplate {
  readonly id: `tile.${string}`;
  readonly passable: boolean;
  readonly transparent: boolean;
  readonly nameKey?: string;
  readonly glyph?: Glyph;
}

export interface CreatureTemplate {
  readonly id: `creature.${string}`;
  readonly speed: number;
  readonly sightRadius?: number;
  readonly nameKey?: string;
  readonly glyph?: Glyph;
  readonly maxHp?: number;
  readonly stats?: Stats;
  readonly faction?: FactionId;
  readonly brain?: BrainProfileId;
  readonly naturalWeapon?: NaturalWeapon;
  readonly startingItems?: readonly ItemStack[];
}

export interface NaturalWeapon {
  readonly dice: readonly [count: number, sides: number];
  readonly verbKey: string;
  readonly hitBonus?: number;
}

export interface RangedWeapon {
  readonly ammo: ItemTemplateId;
  readonly capacity: number;
  readonly range: number;
  readonly fireCost: number;
  readonly reloadCost: number;
  readonly dice: readonly [count: number, sides: number];
  readonly verbKey: string;
  readonly hitBonus?: number;
}

interface ItemBase {
  readonly id: ItemTemplateId;
  readonly nameKey: string;
  readonly descriptionKey: string;
  readonly glyph: Glyph;
  readonly tone?: "tech" | "psi";
  readonly weight: number;
}

export type ItemTemplate = ItemBase &
  (
    | { readonly kind: "melee"; readonly stackable: false; readonly weapon: NaturalWeapon }
    | { readonly kind: "ranged"; readonly stackable: false; readonly weapon: RangedWeapon }
    | { readonly kind: "armor"; readonly stackable: false; readonly protection: number }
    | { readonly kind: "misc"; readonly stackable: boolean }
  );

export type Attitude = "hostile" | "neutral" | "friendly";
export type Behavior =
  | "flee"
  | "keepDistance"
  | "rangedAttack"
  | "meleeAttack"
  | "chase"
  | "investigate"
  | "wander"
  | "idle";

export interface BrainProfile {
  readonly behaviors: readonly Behavior[];
  readonly fleeBelow: number;
  readonly preferredRange?: number;
}

export interface ContentRegistry {
  readonly tiles: readonly TileTemplate[];
  readonly creatures: Readonly<Partial<Record<TemplateId, CreatureTemplate>>>;
  readonly items?: Readonly<Partial<Record<ItemTemplateId, ItemTemplate>>>;
  readonly brains?: Readonly<Partial<Record<BrainProfileId, BrainProfile>>>;
  readonly relations?: Readonly<
    Partial<Record<FactionId, Readonly<Partial<Record<FactionId, Attitude>>>>>
  >;
}

export function creatureTemplate(
  content: ContentRegistry,
  id: TemplateId | undefined,
): CreatureTemplate | undefined {
  return id === undefined ? undefined : content.creatures[id];
}

export function creatureSpeed(
  content: ContentRegistry,
  templateId: TemplateId | undefined,
): number {
  const speed = creatureTemplate(content, templateId)?.speed;
  if (speed === undefined || !Number.isSafeInteger(speed) || speed <= 0) {
    throw new Error(`Invalid creature speed for template ${templateId}.`);
  }
  return speed;
}
