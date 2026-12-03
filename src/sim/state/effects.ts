import type { EntityId } from "../core/ids";
import type { Wound } from "./wounds";

export type EffectId = `effect.${string}`;
export type PsiAbilityId = `psi.${string}`;

export interface ActiveEffect {
  readonly effectId: EffectId;
  expiresAt: number;
  nextTickAt?: number;
  sourceId?: EntityId;
  stacks: number;
  wound?: Wound;
}

export interface PsiState {
  points: number;
  recovery: number;
  recoveryFraction?: number;
}

export function isEffectId(value: unknown): value is EffectId {
  return typeof value === "string" && /^effect\.[^.\s][^\s]*$/u.test(value);
}

export function isPsiAbilityId(value: unknown): value is PsiAbilityId {
  return typeof value === "string" && /^psi\.[^.\s][^\s]*$/u.test(value);
}
