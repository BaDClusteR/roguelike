import type { FoundCode, SpentLock } from "../security/codes";
import type { MemoRecord } from "../rules/memo";
import type { StaffRef, StoryFinding, TraceDocument } from "../world/traces";
import type { NpcGroupMembership } from "../ai/groups";
import type { FacilityMap, Powered } from "../world/facility";
import type { RememberedPower } from "../world/power-memory";
import type { QuestId, QuestState } from "../quests/types";
import type { MerchantState } from "../trade/types";
import type { DialogId, Interaction } from "../dialog/types";
import type { Point } from "../core/geometry";
import type { GridSize } from "../core/grid";
import type { BrainProfileId, EntityId, FactionId, LocationId, TemplateId } from "../core/ids";
import type { RngState } from "../core/rng";
import type { LogEntry } from "../events/log";
import type { Door, LocationExit, WorldIndex } from "../world/world";
import type { Smoke } from "../rules/smoke";
import type { DeployedDevice } from "../rules/devices";
import type { TerminalId } from "../terminal/types";
import type { ScheduleId } from "../world/schedule";
import type { Needs } from "../rules/needs";
import type { HeardNoise } from "../rules/noise";
import type { ScheduledExplosion } from "../rules/blast";
import type { Lighting, LightSource } from "../rules/light";
import type { CombatState } from "./combat";
import type { RunStatistics } from "./statistics";
import type { ActiveEffect, PsiState } from "./effects";
import type { Bleeding, CellBlood, Corpse } from "./blood";
import type { Attribute, Progression } from "./progression";
import type { EquipSlot, ItemId, ItemInstance } from "./items";
import type { ZoneId } from "./wounds";
import type { FlagValue, ObjectId, ScriptZone, Trigger } from "../script/types";

export interface ActorState {
  nextActAt: number;
}

export type Stats = Readonly<Record<Exclude<Attribute, "attention">, number>> & {
  readonly armor: number;
  /** Creatures without a number of their own are as attentive as anybody. */
  readonly attention?: number;
};

export const THREAT_NOTICE_COOLDOWN_TURNS = 6;

export const activities = ["sleep", "eat", "wander", "guard"] as const;
export type Activity = (typeof activities)[number];
export const partySituations = ["enemy", "flee", "hurt", "empty", "victory"] as const;
export type PartySituation = (typeof partySituations)[number];

export interface Companion {
  readonly leaderId: EntityId;
  friendlyHits?: number;
  lastSpeech?: Partial<Record<PartySituation, number>>;
}

export interface TacticsMemory {
  readonly post?: Point;
  readonly warned?: EntityId;
  readonly called?: EntityId;
  readonly packed?: true;
  readonly waypoint?: number;
  readonly ambush?: { readonly point: Point; readonly until: number };
  readonly retreat?: { readonly from: Point; readonly until: number };
}

export interface BrainMemory {
  readonly post?: Point;
  readonly attackedBy?: { readonly id: EntityId; readonly until: number };
  readonly targetId?: EntityId;
  readonly lastSeenAt?: Point;
  readonly lostInSmokeAt?: number;
  readonly awareness?: { readonly level: "suspicious" | "alert"; readonly until: number };
  readonly noise?: HeardNoise;
  readonly awakenedUntil?: number;
  readonly decoyAt?: number;
  readonly tactics?: TacticsMemory;
  readonly diversion?: { readonly source: EntityId; readonly point: Point; readonly until: number };
}

export interface Entity {
  readonly staff?: StaffRef;
  readonly readable?: TraceDocument;
  readonly container?: true;
  readonly tetherZone?: string;
  readonly npcGroup?: NpcGroupMembership;
  powered?: Powered;
  controls?: Powered;
  schematic?: string;
  talker?: DialogId;
  merchant?: MerchantState;
  readonly id: EntityId;
  readonly tag?: string;
  readonly object?: ObjectId;
  soot?: true;
  readonly terminal?: TerminalId;
  camera?: { angle: number; readonly channel: number; seen?: Record<number, number> };
  recordedMail?: readonly import("../world/incident").IncidentDispatch[];
  readonly schedule?: ScheduleId;
  readonly lightSource?: LightSource;
  activity?: Activity;
  companion?: Companion;
  combat?: CombatState;
  templateId?: TemplateId;
  position?: Point;
  actor?: ActorState;
  health?: { hp: number };
  bleeding?: Bleeding;
  progression?: Progression;
  effects?: ActiveEffect[];
  psi?: PsiState;
  needs?: Needs;
  invulnerable?: boolean;
  stats?: Partial<Stats>;
  faction?: FactionId;
  hostileTo?: EntityId[];
  brain?: { readonly profileId: BrainProfileId; memory: BrainMemory };
  inventory?: { items: ItemInstance[] };
  equipment?: Partial<Record<EquipSlot, ItemId>>;
  item?: ItemInstance;
}

export type Actor = Entity & { actor: ActorState };

export interface CoreState {
  statistics: RunStatistics;
  findings?: Record<string, StoryFinding>;
  readDocuments?: Record<string, true>;
  codes?: Record<string, FoundCode>;
  spentLocks?: Record<string, SpentLock>;
  memo?: MemoRecord;
  recentThreats?: Record<EntityId, number>;
  quests?: Partial<Record<QuestId, QuestState>>;
  interaction?: Interaction;
  factions?: Partial<Record<FactionId, number>>;
  flags?: Record<string, FlagValue>;
  firedTriggers?: Record<string, true>;
  attackedSurrendered?: true;
  fullbright?: true;
  knownZones?: Partial<Record<TemplateId, ZoneId[]>>;
  readonly meta: { readonly worldSeed: string; cheats?: true };
  time: number;
  rng: RngState;
  nextId: EntityId;
  readonly playerId: EntityId;
  activeLocationId: LocationId;
  world?: WorldIndex;
  log: LogEntry[];
}

export interface LocationState extends GridSize {
  facility?: FacilityMap;
  power?: Record<string, boolean>;
  readonly id: LocationId;
  lighting?: Lighting;
  readonly zones?: Readonly<Record<string, ScriptZone>>;
  readonly triggers?: readonly Trigger[];
  tiles: Uint16Array;
  explored: Uint8Array;
  rememberedTiles?: Uint16Array;
  rememberedPower?: Record<number, RememberedPower>;
  entities: Record<EntityId, Entity>;
  blood?: Record<number, CellBlood>;
  soot?: Record<number, true>;
  smoke?: Record<number, Smoke>;
  devices?: Record<EntityId, DeployedDevice>;
  scheduled?: Record<EntityId, ScheduledExplosion>;
  /** Water that still runs, by the cell it comes from. */
  leaks?: Record<number, { at: number; left: number }>;
  corpses?: Record<EntityId, Corpse>;
  terrainDamage?: Record<number, number>;
  doors?: Record<number, Door>;
  exits?: Record<number, LocationExit>;
  lastSimulatedAt?: number;
}

export interface GameView {
  core: CoreState;
  location: LocationState;
}
