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
import type { CombatState } from "./combat";
import type { ActiveEffect, PsiState } from "./effects";
import type { Bleeding, BloodStain, Corpse } from "./blood";
import type { Attribute, Progression } from "./progression";
import type { EquipSlot, ItemId, ItemInstance } from "./items";
import type { ZoneId } from "./wounds";
import type { FlagValue, ObjectId, ScriptZone, Trigger } from "../script/types";

export interface ActorState {
  nextActAt: number;
}

export type Stats = Readonly<Record<Attribute, number>> & {
  readonly armor: number;
};

export interface BrainMemory {
  readonly targetId?: EntityId;
  readonly lastSeenAt?: Point;
}

export interface Entity {
  talker?: DialogId;
  merchant?: MerchantState;
  readonly id: EntityId;
  readonly tag?: string;
  readonly object?: ObjectId;
  combat?: CombatState;
  templateId?: TemplateId;
  position?: Point;
  actor?: ActorState;
  health?: { hp: number };
  bleeding?: Bleeding;
  progression?: Progression;
  effects?: ActiveEffect[];
  psi?: PsiState;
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
  quests?: Partial<Record<QuestId, QuestState>>;
  interaction?: Interaction;
  factions?: Partial<Record<FactionId, number>>;
  flags?: Record<string, FlagValue>;
  firedTriggers?: Record<string, true>;
  attackedSurrendered?: true;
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
  readonly id: LocationId;
  readonly zones?: Readonly<Record<string, ScriptZone>>;
  readonly triggers?: readonly Trigger[];
  tiles: Uint16Array;
  explored: Uint8Array;
  entities: Record<EntityId, Entity>;
  blood?: Record<number, BloodStain>;
  soot?: Record<number, true>;
  smoke?: Record<number, Smoke>;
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
