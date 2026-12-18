import type { WorldTraces } from "./traces";
import type { FacilityPlan, Powered } from "./facility";
import type { Point } from "../core/geometry";
import type { GridSize } from "../core/grid";
import type { EntityId, LocationId, TemplateId } from "../core/ids";
import type { TileTemplate } from "../templates";
import type { LocationMap } from "./build-location";
import type { ObjectId } from "../script/types";
import type { CodeLock } from "../security/types";
import type { TerminalId } from "../terminal/types";
import type { Lighting } from "../rules/light";
import type { Activity, Actor } from "../state/state";
import type { Appointment, DailyInterval } from "./schedule";

import type { HistoryFact, Site } from "./overworld";

export type ExitKind = "exit" | "up" | "down" | "overworld" | "site" | "lift";

export interface LocationExit {
  readonly powered?: Powered;
  readonly kind: ExitKind;
  readonly position: Point;
  readonly destination: LocationId;
  readonly arrival: Point;
}

export interface Door {
  badgeLock?: {
    readonly room: number;
    denied?: readonly number[];
    /** The Courier has seen who may pass. */
    inspected?: true;
  };
  access?: string;
  powered?: Powered;
  gate?: true;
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

interface GeneratorBase {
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
}

export type GeneratorParams = GridSize &
  GeneratorBase &
  (
    | { readonly kind: "caves" | "rooms" }
    | {
        readonly kind: "maze";
        readonly passageWidth: number;
        readonly deadEndRemoval: number;
        readonly rooms: number;
        readonly theme: string;
        readonly depth: number;
      }
    | {
        readonly kind: "facility";
        readonly layout: "laboratory" | "ship";
        readonly theme: string;
        readonly depth: number;
        readonly code?: { readonly key: string; readonly terminals: readonly TerminalId[] };
      }
  );

export interface LocationDefinition {
  readonly id: LocationId;
  readonly nameKey: string;
  /** Legacy replacement tile, removed by the world content upgrade. */
  readonly breachedWall?: TileTemplate["id"];
  readonly kind: "settlement" | "outdoor" | "dungeon" | "overworld";
  readonly temporary?: true;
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
  facilities?: Record<string, FacilityPlan>;
  readonly locations: Record<LocationId, LocationIndexEntry>;
  traces?: WorldTraces;
  overworld?: LocationId;
  sites?: Record<string, Site>;
  history?: HistoryFact[];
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
