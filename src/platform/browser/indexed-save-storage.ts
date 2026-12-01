import type { SaveIndexEntry, SaveStorage, SaveTransaction } from "../../app/save-storage";

type SavedRecord = Awaited<ReturnType<SaveTransaction["read"]>>;
type SavedLocation = Awaited<ReturnType<SaveTransaction["snapshot"]>>;

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

export function createIndexedSaveStorage(name = "rl-game-saves"): SaveStorage {
  let database: Promise<IDBDatabase> | undefined;
  function open(): Promise<IDBDatabase> {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const handle = indexedDB.open(name, 1);
      handle.onupgradeneeded = () => {
        handle.result.createObjectStore("saves");
        handle.result.createObjectStore("snapshots", { autoIncrement: true });
      };
      handle.onsuccess = () => {
        handle.result.onversionchange = () => {
          handle.result.close();
          database = undefined;
        };
        resolve(handle.result);
      };
      handle.onerror = () => reject(handle.error);
      handle.onblocked = () => reject(new Error("Save database is locked by another tab."));
    }).catch((error: unknown) => {
      database = undefined;
      throw error;
    });
    return database;
  }

  return {
    async transaction(mode, work) {
      const db = await open();
      const transaction = db.transaction(["saves", "snapshots"], mode);
      const saves = transaction.objectStore("saves");
      const snapshots = transaction.objectStore("snapshots");
      const completed = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () =>
          reject(transaction.error ?? new Error("Save transaction aborted."));
      });
      void completed.catch(() => {});
      const access: SaveTransaction = {
        list: () =>
          request(saves.getAll(IDBKeyRange.bound("index:", "index:\uffff"))) as Promise<
            SaveIndexEntry[]
          >,
        read: (id) => request(saves.get(`save:${id}`)) as Promise<SavedRecord>,
        async put(header, record) {
          await request(saves.put(header, `index:${record.id}`));
          await request(saves.put(record, `save:${record.id}`));
        },
        async remove(id) {
          await request(saves.delete(`index:${id}`));
          await request(saves.delete(`save:${id}`));
        },
        snapshot: (id) => request(snapshots.get(id)) as Promise<SavedLocation>,
        async addSnapshot(location) {
          const id = await request(snapshots.add(location));
          if (typeof id !== "number") {
            throw new Error("Invalid location snapshot key.");
          }
          return id;
        },
        async removeSnapshot(id) {
          await request(snapshots.delete(id));
        },
      };
      try {
        const result = await work(access);
        await completed;
        return result;
      } catch (error) {
        try {
          transaction.abort();
        } catch {
          // The transaction may already have aborted.
        }
        await completed.catch(() => {});
        throw error;
      }
    },
  };
}
