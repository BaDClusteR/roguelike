import type { Point } from "../core/geometry";
import type { GridSize } from "../core/grid";
import type { LocationId, TemplateId } from "../core/ids";
import type { LocationMap } from "./build-location";
import type { ObjectId } from "../script/types";

export type ExitKind = "exit" | "up" | "down";

export interface LocationExit {
  readonly kind: ExitKind;
  readonly position: Point;
  readonly destination: LocationId;
  readonly arrival: Point;
}

export interface Door {
  readonly tag?: string;
  readonly interaction?: ObjectId;
  readonly openTile: number;
  readonly closedTile: number;
  open: boolean;
  locked?: true;
}

export type GeneratorParams = GridSize & {
  readonly kind: "caves" | "rooms";
  readonly floor: number;
  readonly wall: number;
  readonly door?: Omit<Door, "open">;
  readonly population: readonly { readonly templateId: TemplateId; readonly count: number }[];
};

export interface LocationDefinition {
  readonly id: LocationId;
  readonly nameKey: string;
  readonly kind: "settlement" | "outdoor" | "dungeon";
  readonly source: { readonly kind: "map"; readonly map: LocationMap } | GeneratorParams;
  readonly exits: readonly LocationExit[];
  readonly entry: Point;
}

export interface LocationIndexEntry extends LocationDefinition {
  generated: boolean;
  revision: number;
}

export interface WorldIndex {
  readonly locations: Record<LocationId, LocationIndexEntry>;
}
