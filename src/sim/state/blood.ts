import { CELL_FACES, cellFaceMask } from "../core/geometry";
import type { CellFace, Point } from "../core/geometry";
import type { TemplateId } from "../core/ids";
import type { StaffRef } from "../world/traces";

export type BloodColor = `blood.${string}`;

export interface BloodProfile {
  readonly color: BloodColor;
  readonly volume?: number;
}

export interface BloodStain {
  color: BloodColor;
  amount: number;
  scorched?: true;
}

export type WallBlood = { readonly faces: Partial<Record<CellFace, BloodStain>> };
export type CellBlood = BloodStain | WallBlood;

export function bloodOnWall(stain: BloodStain): WallBlood {
  return { faces: Object.fromEntries(CELL_FACES.map((face) => [face, { ...stain }])) };
}

export function bloodFacing(
  stain: Readonly<CellBlood> | undefined,
  cell: Point,
  eye?: Point,
): Readonly<BloodStain> | undefined {
  if (!stain || !("faces" in stain)) {
    return stain;
  }
  const mask = cellFaceMask(cell, eye ?? cell);
  let strongest: Readonly<BloodStain> | undefined;
  CELL_FACES.forEach((face, index) => {
    const candidate = stain.faces[face];
    if (mask & (1 << index) && candidate && (!strongest || candidate.amount > strongest.amount)) {
      strongest = candidate;
    }
  });
  return strongest;
}

export interface Bleeding {
  until: number;
  nextAt: number;
}

export interface Corpse {
  position: Point;
  readonly templateId?: TemplateId;
  /** Who it was, when that is known: the clothes and the hair stay the same without the badge. */
  readonly staff?: StaffRef;
  readonly skeleton?: true;
  charred?: true;
  leak?: { readonly color: BloodColor; remaining: number; nextAt: number };
}

export const BLOOD_POOL_MIN = 4;
export const BLOOD_CELL_CAPACITY = 7;
