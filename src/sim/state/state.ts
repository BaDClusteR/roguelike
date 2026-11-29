import type { Point } from "../core/geometry";
import type { GridSize } from "../core/grid";
import type { BrainProfileId, EntityId, FactionId, LocationId, TemplateId } from "../core/ids";
import type { RngState } from "../core/rng";
import type { LogEntry } from "../events/log";
import type { EquipSlot, ItemId, ItemInstance } from "./items";

export interface ActorState {
  nextActAt: number;
}

export interface Stats {
  readonly strength: number;
  readonly dexterity: number;
  readonly intelligence: number;
  readonly armor: number;
}

export interface BrainMemory {
  readonly targetId?: EntityId;
  readonly lastSeenAt?: Point;
}

export interface Entity {
  readonly id: EntityId;
  templateId?: TemplateId;
  position?: Point;
  actor?: ActorState;
  health?: { hp: number };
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
  readonly meta: { readonly worldSeed: string };
  time: number;
  rng: RngState;
  nextId: EntityId;
  readonly playerId: EntityId;
  activeLocationId: LocationId;
  log: LogEntry[];
}

export interface LocationState extends GridSize {
  readonly id: LocationId;
  tiles: Uint16Array;
  explored: Uint8Array;
  entities: Record<EntityId, Entity>;
}

export interface GameView {
  core: CoreState;
  location: LocationState;
}
