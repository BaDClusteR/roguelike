import type { LocationId } from "../core/ids";

export const ATTRIBUTES = [
  "strength",
  "dexterity",
  "intelligence",
  "attention",
  "technique",
] as const;
export type Attribute = (typeof ATTRIBUTES)[number];

export interface Progression {
  xp: number;
  allocation: Attribute[];
  visited: LocationId[];
}

export interface ProgressionRules {
  readonly thresholds: readonly number[];
  readonly pointsPerLevel: number;
  readonly discoveryXp?: Readonly<Partial<Record<LocationId, number>>>;
}

export function isAttribute(value: unknown): value is Attribute {
  return ATTRIBUTES.some((attribute) => attribute === value);
}
