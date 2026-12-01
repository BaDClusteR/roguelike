import type { CalendarStart, QuestId, QuestTemplate } from "./quests/types";
import type { MerchantId, TradeSettings } from "./trade/types";
import type { DialogId, DialogTemplate } from "./dialog/types";
import type { BrainProfileId, FactionId, TemplateId } from "./core/ids";
import type { EffectId, PsiAbilityId } from "./state/effects";
import type { BloodProfile } from "./state/blood";
import type { ProgressionRules } from "./state/progression";
import type { Attribute } from "./state/progression";
import type { Morale, PerkRule, SpecialShape } from "./state/combat";
import type { ObjectId, ObjectTemplate } from "./script/types";
import type {
  BodyId,
  BodyZone,
  RecoveryRules,
  Treatment,
  WoundProfile,
  ZoneId,
} from "./state/wounds";

export const DEFAULT_CREATURE_MASS = 72_000;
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
  readonly drag?: number;
  readonly nameKey?: string;
  readonly glyph?: Glyph;
  readonly wallStyle?: "double";
  readonly stainSurface?: "floor" | "wall";
  readonly destructible?: { readonly hp: number; readonly becomes: TileTemplate["id"] };
}

export interface CreatureTemplate {
  readonly id: `creature.${string}`;
  readonly speed: number;
  readonly mass?: number;
  readonly sightRadius?: number;
  readonly nameKey?: string;
  readonly glyph?: Glyph;
  readonly maxHp?: number;
  readonly occupationKey?: string;
  readonly talker?: DialogId;
  readonly merchant?: MerchantId;
  readonly stats?: Stats;
  readonly faction?: FactionId;
  readonly brain?: BrainProfileId;
  readonly naturalWeapon?: NaturalWeapon;
  readonly startingItems?: readonly ItemStack[];
  readonly psiAbilities?: readonly PsiAbilityId[];
  readonly blood?: BloodProfile;
  readonly xp?: number;
  readonly specialAttack?: SpecialAttack;
  readonly body?: BodyId;
}

export interface WeaponAccuracy {
  readonly dice: readonly [count: number, sides: number];
  readonly verbKey: string;
  readonly hitBonus?: number;
  readonly aimCost?: number;
  readonly minStrength?: number;
  readonly critical?: number;
  readonly twoHanded?: boolean;
}

export interface NaturalWeapon extends WeaponAccuracy {
  readonly attackCost?: number;
  readonly drawsBlood?: boolean;
  readonly onHit?: { readonly effectId: EffectId; readonly chance: number };
}

export type ActionEffect =
  | { readonly type: "effect"; readonly effectId: EffectId }
  | { readonly type: "heal" | "damage"; readonly amount: number }
  | { readonly type: "push"; readonly force: number };

export interface EffectTemplate {
  readonly nameKey: string;
  readonly descriptionKey?: string;
  readonly duration: number;
  readonly kind: "buff" | "debuff";
  readonly modifiers?: Readonly<Partial<Record<keyof Stats | "speed" | "hitBonus", number>>>;
  readonly periodic?: { readonly interval: number; readonly damage: number };
  readonly stacking:
    { readonly kind: "refresh" } | { readonly kind: "stack"; readonly max: number };
  readonly after?: EffectId;
  readonly interruptsPreparation?: boolean;
  readonly wound?: WoundProfile;
  readonly suppressesWounds?: boolean;
}

export interface PsiAbility {
  readonly nameKey: string;
  readonly cost: number;
  readonly time: number;
  readonly aim:
    { readonly kind: "self" } | { readonly kind: "actor" | "cell"; readonly range: number };
  readonly effects: readonly ActionEffect[];
}

export interface Consumable {
  readonly time: number;
  readonly effects: readonly ActionEffect[];
  readonly inCombat?: boolean;
  readonly treatment?: Treatment;
}

export interface RangedWeapon extends WeaponAccuracy {
  readonly ammo: ItemTemplateId;
  readonly capacity: number;
  readonly range: number;
  readonly fireCost: number;
  readonly reloadCost: number;
  readonly effectiveRange?: number;
  readonly recoilCost?: number;
}

export interface SpecialAttack {
  readonly shape: SpecialShape;
  readonly range: number;
  readonly prepareCost: number;
  readonly recoverCost: number;
  readonly damage: number;
  readonly force?: number;
  readonly effectId?: EffectId;
  readonly cueKey: string;
}

export interface Perk {
  readonly attribute: Attribute;
  readonly threshold: number;
  readonly rule: PerkRule;
  readonly nameKey: string;
}

export interface BlastProfile {
  readonly radius: number;
  readonly damage: number;
  readonly force: number;
  readonly edgePercent: number;
  readonly terrainDamage: number;
}

interface ItemBase {
  readonly value?: number;
  readonly id: ItemTemplateId;
  readonly nameKey: string;
  readonly descriptionKey: string;
  readonly glyph: Glyph;
  readonly tone?: "tech" | "psi";
  readonly weight: number;
  readonly explosion?: BlastProfile;
}

export type ItemTemplate = ItemBase &
  (
    | { readonly kind: "melee"; readonly stackable: false; readonly weapon: NaturalWeapon }
    | { readonly kind: "ranged"; readonly stackable: false; readonly weapon: RangedWeapon }
    | {
        readonly kind: "armor";
        readonly stackable: false;
        readonly protection: number;
        readonly covers?: readonly ZoneId[];
      }
    | {
        readonly kind: "misc";
        readonly stackable: boolean;
        readonly use?: Consumable;
        readonly bloodSpread?: number;
      }
  );

export type Attitude = "hostile" | "neutral" | "friendly";
export type Behavior =
  | "flee"
  | "useItem"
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
  readonly opensDoors?: boolean;
  readonly morale?: {
    readonly outcome: Morale;
    readonly below: number;
    readonly returnAfter?: number;
  };
}

export interface ContentRegistry {
  readonly quests?: Readonly<Partial<Record<QuestId, QuestTemplate>>>;
  readonly calendar?: CalendarStart;
  readonly trade?: TradeSettings;
  readonly dialogs?: Readonly<Partial<Record<DialogId, DialogTemplate>>>;
  readonly tiles: readonly TileTemplate[];
  readonly creatures: Readonly<Partial<Record<TemplateId, CreatureTemplate>>>;
  readonly items?: Readonly<Partial<Record<ItemTemplateId, ItemTemplate>>>;
  readonly effects?: Readonly<Partial<Record<EffectId, EffectTemplate>>>;
  readonly psiAbilities?: Readonly<Partial<Record<PsiAbilityId, PsiAbility>>>;
  readonly brains?: Readonly<Partial<Record<BrainProfileId, BrainProfile>>>;
  readonly progression?: ProgressionRules;
  readonly perks?: readonly Perk[];
  readonly objects?: Readonly<Partial<Record<ObjectId, ObjectTemplate>>>;
  readonly bodies?: Readonly<Partial<Record<BodyId, readonly BodyZone[]>>>;
  readonly recovery?: RecoveryRules;
  readonly duels?: readonly {
    readonly weapon?: ItemTemplateId;
    readonly attacker: TemplateId;
    readonly defender: TemplateId;
    readonly minimum: number;
    readonly maximum: number;
  }[];
  readonly factionNames?: Readonly<Partial<Record<FactionId, string>>>;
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
