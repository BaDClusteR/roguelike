import type { LocationId } from "../core/ids";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";

export interface LocationReader {
  get(id: LocationId): DeepReadonly<LocationState> | undefined;
  has(id: LocationId): boolean;
  isDirty(id: LocationId): boolean;
  version(id: LocationId): number;
  ids(): readonly LocationId[];
}

export interface LocationStore extends LocationReader {
  get(id: LocationId): LocationState | undefined;
  put(location: LocationState): void;
  remove(id: LocationId): void;
  markDirty(id: LocationId): void;
  clearDirty(id: LocationId): void;
}

export function createLocationStore(): LocationStore {
  const locations = new Map<LocationId, LocationState>();
  const dirty = new Set<LocationId>();
  const versions = new Map<LocationId, number>();
  const touch = (id: LocationId) => {
    dirty.add(id);
    versions.set(id, (versions.get(id) ?? 0) + 1);
  };
  return {
    get: (id) => locations.get(id),
    has: (id) => locations.has(id),
    isDirty: (id) => dirty.has(id),
    version: (id) => versions.get(id) ?? 0,
    ids: () => [...locations.keys()],
    put(location) {
      locations.set(location.id, location);
      touch(location.id);
    },
    remove(id) {
      locations.delete(id);
      dirty.delete(id);
      versions.delete(id);
    },
    markDirty(id) {
      if (locations.has(id)) {
        touch(id);
      }
    },
    clearDirty(id) {
      dirty.delete(id);
    },
  };
}
