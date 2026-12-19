import type { Point } from "../core/geometry";
import type { TemplateId } from "../core/ids";
import type { EffectId, PsiAbilityId } from "./effects";
import type { ItemTemplateId } from "./items";
import type { ObjectId } from "../script/types";

export type DamageCause =
  | { readonly kind: "attack"; readonly creature?: TemplateId; readonly weapon?: ItemTemplateId }
  | {
      readonly kind: "blast";
      readonly explosive?: ItemTemplateId | ObjectId;
      readonly weapon?: ItemTemplateId;
    }
  | { readonly kind: "effect"; readonly id: EffectId | PsiAbilityId | ItemTemplateId };

export type BlastCause = Extract<DamageCause, { kind: "blast" }>;

export interface RunStatistics {
  steps: number;
  saves: number;
  doors: number;
  damageDealt: number;
  damageTaken: number;
  shots: Partial<Record<ItemTemplateId, { fired: number; hit: number }>>;
  kills: Partial<Record<TemplateId, number>>;
  itemsUsed: Partial<Record<ItemTemplateId, number>>;
  strongest?: { readonly creature: TemplateId; readonly health: number };
  strongestHit?: { readonly amount: number; readonly cause: DamageCause };
  death?: DamageCause;
  /** Where the hero has fallen and whether a lantern was still burning in their hand. */
  fall?: { readonly place: Point; readonly lantern: boolean };
}

export function freshStatistics(): RunStatistics {
  return {
    steps: 0,
    saves: 0,
    doors: 0,
    damageDealt: 0,
    damageTaken: 0,
    shots: {},
    kills: {},
    itemsUsed: {},
  };
}
