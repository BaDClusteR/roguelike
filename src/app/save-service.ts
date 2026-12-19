import type { Game } from "../sim/game";
import type { MemoRecord } from "../sim/rules/memo";
import { progressionSummary } from "../sim/rules/progression";
import { checkSnapshot, decodeSave, encodeSave } from "../sim/save/codec";
import { SAVE_VERSION } from "../sim/save/types";
import type { GameSnapshot, SaveHeader, SaveKind, SaveRecord } from "../sim/save/types";
import type { ContentRegistry } from "../sim/templates";
import type { SaveIndexEntry, SaveStorage, SaveTransaction } from "./save-storage";

export class SaveFailure extends Error {
  constructor(readonly key: string) {
    super(key);
  }
}

export interface SaveMetrics {
  readonly bytes: number;
  readonly snapshots: number;
  readonly ms: number;
}

interface Baseline {
  readonly playthroughId: string;
  readonly refs: SaveRecord["locationRefs"];
  readonly versions: Readonly<Record<string, number>>;
}

const newest = (a: SaveHeader, b: SaveHeader) => b.createdAt - a.createdAt;
const references = (entries: readonly SaveIndexEntry[]) =>
  new Set(entries.flatMap(({ locationRefs }) => Object.values(locationRefs)));

async function remove(
  tx: SaveTransaction,
  entries: readonly SaveIndexEntry[],
  obsolete: readonly SaveIndexEntry[],
): Promise<void> {
  const deadIds = new Set(obsolete.map(({ id }) => id));
  const retained = references(entries.filter(({ id }) => !deadIds.has(id)));
  for (const { id } of obsolete) {
    await tx.remove(id);
  }
  for (const ref of references(obsolete)) {
    if (!retained.has(ref)) {
      await tx.removeSnapshot(ref);
    }
  }
}

export class SaveService {
  private readonly baselines = new WeakMap<Game, Baseline>();
  private tail = Promise.resolve();
  private requestedPersistence = false;
  metrics: SaveMetrics | undefined;

  constructor(
    private readonly storage: SaveStorage,
    private readonly content: ContentRegistry,
    private readonly id: () => string,
    private readonly now: () => number,
    private readonly measure: () => number,
    private readonly persist?: () => Promise<unknown>,
    private readonly upgrade: (snapshot: GameSnapshot) => GameSnapshot = (snapshot) => snapshot,
  ) {}

  private capture(
    snapshot: GameSnapshot,
    playthroughId: string,
    kind: SaveKind,
    name: string,
  ): SaveRecord {
    const { core, locations } = snapshot;
    const hero = locations.find(({ id }) => id === core.activeLocationId)?.entities[core.playerId];
    if (!hero?.actor) {
      throw new SaveFailure("save.dead");
    }
    return {
      id: this.id(),
      playthroughId,
      name,
      kind,
      createdAt: this.now(),
      summary: {
        time: core.time,
        level:
          hero.progression && this.content.progression
            ? progressionSummary(this.content.progression, hero.progression).level
            : 1,
        location:
          core.world?.locations[core.activeLocationId]?.nameKey ?? `${core.activeLocationId}.name`,
        cheats: core.meta.cheats === true,
        saves: core.statistics.saves,
        seed: core.meta.worldSeed,
      },
      saveVersion: SAVE_VERSION,
      core,
      locationRefs: {},
    };
  }

  private async write(
    data: SaveRecord,
    snapshot: GameSnapshot,
    baseline?: Baseline,
    versions?: Readonly<Record<string, number>>,
  ) {
    const started = this.measure();
    let count = 0;
    let bytes = new TextEncoder().encode(JSON.stringify(data)).length;
    const record = await this.storage.transaction("readwrite", async (tx) => {
      const index = await tx.list();
      const alive = references(index);
      const refs = Object.fromEntries(
        await Promise.all(
          snapshot.locations.map(async (location) => {
            const prior = baseline?.refs[location.id];
            if (
              prior !== undefined &&
              alive.has(prior) &&
              baseline?.versions[location.id] === versions?.[location.id]
            ) {
              return [location.id, prior] as const;
            }
            count += 1;
            bytes +=
              location.tiles.byteLength +
              location.explored.byteLength +
              new TextEncoder().encode(
                JSON.stringify({ ...location, tiles: undefined, explored: undefined }),
              ).length;
            return [location.id, await tx.addSnapshot(location)] as const;
          }),
        ),
      );
      const latest = index.reduce((time, existing) => Math.max(time, existing.createdAt), 0);
      const { core, saveVersion, ...header } = {
        ...data,
        locationRefs: refs,
        createdAt: Math.max(data.createdAt, latest + 1),
      };
      const saved = { ...header, core, saveVersion };
      await tx.put(header, saved);
      if (data.kind !== "manual") {
        const limit = data.kind === "auto" ? 3 : 1;
        const current = [...index, header];
        const overflow = current
          .filter((entry) => entry.playthroughId === data.playthroughId && entry.kind === data.kind)
          .sort(newest)
          .slice(limit);
        await remove(tx, current, overflow);
      }
      return saved;
    });
    this.metrics = { bytes, snapshots: count, ms: this.measure() - started };
    if (!this.requestedPersistence) {
      this.requestedPersistence = true;
      void this.persist?.().catch(() => {});
    }
    return record;
  }

  save(game: Game, kind: SaveKind, name = ""): Promise<SaveHeader> {
    const snapshot = game.snapshot();
    const versions = Object.fromEntries(
      game.locations.ids().map((id) => [id, game.locations.version(id)]),
    );
    const operation = this.tail.then(async () => {
      const baseline = this.baselines.get(game);
      const saves = game.state.core.statistics.saves + 1;
      snapshot.core.statistics.saves = saves;
      const data = this.capture(snapshot, baseline?.playthroughId ?? this.id(), kind, name.trim());
      const saved = await this.write(data, snapshot, baseline, versions);
      this.baselines.set(game, {
        playthroughId: saved.playthroughId,
        refs: saved.locationRefs,
        versions,
      });
      game.markSaved(versions, saves);
      return saved;
    });
    this.tail = operation.then(
      () => {},
      () => {},
    );
    return operation;
  }

  async list(): Promise<SaveHeader[]> {
    await this.tail;
    return this.storage.transaction("readonly", async (tx) => (await tx.list()).sort(newest));
  }

  // The newest save. The header of an old one does not name the seed: it is taken from its world.
  async latest(): Promise<SaveHeader | undefined> {
    await this.tail;
    return this.storage.transaction("readonly", async (tx) => {
      const [entry] = (await tx.list()).sort(newest);
      if (!entry || entry.summary.seed !== undefined) {
        return entry;
      }
      const seed = (await tx.read(entry.id))?.core?.meta?.worldSeed;
      return seed === undefined ? entry : { ...entry, summary: { ...entry.summary, seed } };
    });
  }

  /** What the Courier of this save has learned from the memo. */
  async memo(id: string): Promise<MemoRecord | undefined> {
    await this.tail;
    return this.storage.transaction(
      "readonly",
      async (tx) => (await tx.read(id))?.core?.memo ?? undefined,
    );
  }

  delete(id: string): Promise<void> {
    return this.storage.transaction("readwrite", async (tx) => {
      const index = await tx.list();
      await remove(
        tx,
        index,
        index.filter((entry) => entry.id === id),
      );
    });
  }

  private read(id: string) {
    return this.storage.transaction("readonly", async (tx) => {
      const record = await tx.read(id);
      if (!record) {
        throw new SaveFailure("save.missing");
      }
      if (
        !record.locationRefs ||
        typeof record.locationRefs !== "object" ||
        Array.isArray(record.locationRefs)
      ) {
        throw new SaveFailure("save.invalid");
      }
      const refs = Object.entries(record.locationRefs);
      const maps = await Promise.all(refs.map(([, ref]) => tx.snapshot(ref)));
      const checked = checkSnapshot(
        record.saveVersion,
        { core: record.core, locations: maps },
        this.content,
      );
      if (!checked.ok) {
        throw new SaveFailure(checked.reason);
      }
      if (!checked.value.locations.every((map, index) => map.id === refs[index]?.[0])) {
        throw new SaveFailure("save.invalid");
      }
      const snapshot = this.upgrade(checked.value);
      return { record, snapshot, upgraded: snapshot !== checked.value };
    });
  }

  async load(id: string, restore: (snapshot: GameSnapshot) => Game): Promise<Game> {
    const { record, snapshot, upgraded } = await this.read(id);
    let game: Game;
    try {
      game = restore(snapshot);
    } catch {
      throw new SaveFailure("save.invalid");
    }
    const versions = Object.fromEntries(
      game.locations.ids().map((location) => [location, game.locations.version(location)]),
    );
    this.baselines.set(game, {
      playthroughId: record.playthroughId,
      refs: !upgraded && record.saveVersion === SAVE_VERSION ? record.locationRefs : {},
      versions,
    });
    return game;
  }

  /** The game of a save only to look at: nothing is written after it. */
  async view(id: string, restore: (snapshot: GameSnapshot) => Game): Promise<Game> {
    return restore((await this.read(id)).snapshot);
  }

  async export(id: string): Promise<string> {
    const { record, snapshot } = await this.read(id);
    return encodeSave(record.name, snapshot);
  }

  async import(json: string): Promise<SaveHeader> {
    const decoded = decodeSave(json, this.content);
    if (!decoded.ok) {
      throw new SaveFailure(decoded.reason);
    }
    const { name } = decoded.value;
    const snapshot = this.upgrade(decoded.value.snapshot);
    return this.write(this.capture(snapshot, this.id(), "manual", name), snapshot);
  }
}
