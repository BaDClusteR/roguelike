import type { CoreState, LocationState } from "../state/state";

export const SAVE_VERSION = 53;

export interface GameSnapshot {
  readonly core: CoreState;
  readonly locations: readonly LocationState[];
}

export type SaveKind = "manual" | "quick" | "auto";

export interface SaveHeader {
  readonly id: string;
  readonly playthroughId: string;
  readonly name: string;
  readonly kind: SaveKind;
  readonly createdAt: number;
  readonly summary: {
    readonly time: number;
    readonly level: number;
    readonly location: string;
    readonly cheats: boolean;
    readonly saves?: number;
    readonly seed?: string;
  };
}

export interface SaveRecord extends SaveHeader {
  readonly saveVersion: number;
  readonly core: CoreState;
  readonly locationRefs: Readonly<Record<string, number>>;
}
