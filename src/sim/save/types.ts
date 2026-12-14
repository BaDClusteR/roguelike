import type { CoreState, LocationState } from "../state/state";

export const SAVE_VERSION = 39;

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
  };
}

export interface SaveRecord extends SaveHeader {
  readonly saveVersion: number;
  readonly core: CoreState;
  readonly locationRefs: Readonly<Record<string, number>>;
}
