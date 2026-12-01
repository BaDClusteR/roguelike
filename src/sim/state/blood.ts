import type { Point } from "../core/geometry";
import type { TemplateId } from "../core/ids";

export type BloodColor = `blood.${string}`;

export interface BloodProfile {
  readonly color: BloodColor;
  readonly volume?: number;
}

export interface BloodStain {
  color: BloodColor;
  amount: number;
}

export interface Bleeding {
  until: number;
  nextAt: number;
}

export interface Corpse {
  readonly position: Point;
  readonly templateId?: TemplateId;
  charred?: true;
  leak?: { readonly color: BloodColor; remaining: number; nextAt: number };
}

export const BLOOD_POOL_MIN = 4;
export const BLOOD_CELL_CAPACITY = 7;
