import type { SaveIndexEntry, SaveStorage, SaveTransaction } from "./save-storage";
import type { SaveRecord } from "../sim/save/types";
import type { LocationState } from "../sim/state/state";

export function createMemorySaveStorage(
  fault?: (operation: "put" | "snapshot") => void,
): SaveStorage {
  let headers = new Map<string, SaveIndexEntry>();
  let records = new Map<string, SaveRecord>();
  let snapshots = new Map<number, LocationState>();
  let next = 1;
  let tail = Promise.resolve();
  return {
    transaction(mode, work) {
      const pending = tail.then(async () => {
        const index = new Map(headers);
        const saves = new Map(records);
        const maps = new Map(snapshots);
        let sequence = next;
        const tx: SaveTransaction = {
          list: async () => structuredClone([...index.values()]),
          read: async (id) => structuredClone(saves.get(id)),
          async put(header, record) {
            index.set(record.id, structuredClone(header));
            fault?.("put");
            saves.set(record.id, structuredClone(record));
          },
          async remove(id) {
            index.delete(id);
            saves.delete(id);
          },
          snapshot: async (id) => structuredClone(maps.get(id)),
          async addSnapshot(location) {
            const id = sequence++;
            maps.set(id, structuredClone(location));
            fault?.("snapshot");
            return id;
          },
          async removeSnapshot(id) {
            maps.delete(id);
          },
        };
        const result = await work(tx);
        if (mode === "readwrite") {
          headers = index;
          records = saves;
          snapshots = maps;
          next = sequence;
        }
        return result;
      });
      tail = pending.then(
        () => {},
        () => {},
      );
      return pending;
    },
  };
}
