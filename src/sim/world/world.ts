import type { Point } from "../core/geometry";
import type { GridSize } from "../core/grid";
import type { EntityId, LocationId, TemplateId } from "../core/ids";
import type { TileTemplate } from "../templates";
import type { LocationMap } from "./build-location";
import type { ObjectId } from "../script/types";
import type { CodeLock } from "../security/types";
import type { Lighting } from "../rules/light";
import type { Activity, Actor } from "../state/state";
import type { Appointment, DailyInterval } from "./schedule";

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
  readonly codeLock?: CodeLock;
  readonly hours?: DailyInterval;
  readonly openTile: number;
  readonly closedTile: number;
  open: boolean;
  locked?: true;
  codeFailures?: number;
  codeLockedUntil?: number;
  duringHours?: boolean;
}

export type GeneratorParams = GridSize & {
  readonly kind: "caves" | "rooms";
  readonly floor: number;
  readonly wall: number;
  readonly bedrock?: number;
  readonly lamp?: number;
  readonly door?: Omit<Door, "open">;
  readonly population: readonly {
    readonly templateId: TemplateId;
    readonly count: number;
    readonly activity?: Activity;
    readonly cluster?: true;
  }[];
};

export interface LocationDefinition {
  readonly id: LocationId;
  readonly nameKey: string;
  /** Legacy replacement tile, removed by the world content upgrade. */
  readonly breachedWall?: TileTemplate["id"];
  readonly kind: "settlement" | "outdoor" | "dungeon";
  readonly lighting?: Lighting;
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
  npcs?: Record<string, NamedNpc>;
  offstage?: Record<string, { readonly entity: Actor; readonly since: number }>;
  appointments?: Record<string, Appointment[]>;
}

export interface NamedNpc {
  readonly id: EntityId;
  readonly home: LocationId;
  readonly homePosition: Point;
  location: LocationId;
  dead?: true;
}
