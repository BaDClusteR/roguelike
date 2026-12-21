import type { Direction } from "../core/geometry";
import type { EffectId } from "./effects";

export type ZoneId = string;
export type BodyId = `body.${string}`;
export type WoundSeverity = "light" | "heavy";
export type Treatment = "bandage" | "splint";

export interface Wound {
  readonly zone: ZoneId;
  readonly severity: WoundSeverity;
  readonly treated?: true;
}

export interface BodyZone {
  readonly id: ZoneId;
  readonly nameKey: string;
  readonly weight: number;
  readonly aimPenalty: number;
  readonly armor?: number;
  readonly weakness?: "armored" | "weak";
  readonly injury?: EffectId;
  /** The limbs a blast in the hand or under the feet tears first. */
  readonly limb?: "hands" | "feet";
  /** Where its name stands around the target while aiming, and the key that picks it. */
  readonly side?: Direction;
}

export interface WoundPenalty {
  readonly hit?: number;
  readonly speed?: number;
  readonly sight?: number;
  readonly sightCap?: number;
  readonly blockedGrip?: true;
  readonly blockedLeap?: true;
  readonly noChase?: true;
  readonly stagger?: true;
  readonly bleeding?: "timed" | "persistent";
}

export interface WoundProfile {
  readonly treatment: Treatment;
  readonly hintKey: string;
  readonly light: WoundPenalty;
  readonly heavy: WoundPenalty;
}

export interface RecoveryRules {
  readonly interval: number;
  readonly heavyLimit: number;
  readonly lightWound: number;
  readonly treatedWound: number;
  readonly rest: number;
  readonly restRate: number;
}
