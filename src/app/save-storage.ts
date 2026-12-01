import type { SaveHeader, SaveRecord } from "../sim/save/types";
import type { LocationState } from "../sim/state/state";

export interface SaveIndexEntry extends SaveHeader {
  readonly locationRefs: SaveRecord["locationRefs"];
}

export interface SaveTransaction {
  list(): Promise<SaveIndexEntry[]>;
  read(id: string): Promise<SaveRecord | undefined>;
  put(header: SaveIndexEntry, record: SaveRecord): Promise<void>;
  remove(id: string): Promise<void>;
  snapshot(id: number): Promise<LocationState | undefined>;
  addSnapshot(location: LocationState): Promise<number>;
  removeSnapshot(id: number): Promise<void>;
}

export interface SaveStorage {
  transaction<T>(
    mode: "readonly" | "readwrite",
    work: (tx: SaveTransaction) => Promise<T>,
  ): Promise<T>;
}
