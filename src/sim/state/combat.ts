import type { Point } from "../core/geometry";
import type { ItemId } from "./items";
import type { EntityId } from "../core/ids";

export type HitQuality = "graze" | "clean" | "critical";
export type Morale = "flee" | "surrender" | "enrage" | "hold";
export type SpecialShape = "adjacent" | "line" | "leap";
export type PerkRule =
  | "heavyHand"
  | "forceDoor"
  | "firmGrip"
  | "quickHands"
  | "snapAim"
  | "sidestep"
  | "trainedEye"
  | "coldCalculation"
  | "efficientPsi";

export interface CombatState {
  busyUntil?: number;
  reloadItem?: ItemId;
  /** Where the target stood when it was taken aim at: a step aside and the aim is gone. */
  aim?: { readonly target: EntityId; readonly stacks: 1 | 2; readonly position?: Point };
  preparation?: { readonly cells: readonly Point[] };
  exposed?: true;
  evaded?: true;
  staggered?: true;
  morale?: Exclude<Morale, "hold">;
  fleeUntil?: number;
  parley?: { readonly since: number; searched?: true; spared?: true; recovered?: true };
  victoryAwarded?: true;
}
