import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import type { Command } from "../sim/commands/command";
import { loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { SMOKE_DURATION } from "../sim/rules/smoke";
import { stateHash } from "../sim/testing/scenario";
import { createMemorySaveStorage } from "./memory-save-storage";
import { createDepotGame } from "./new-game";
import { SaveService } from "./save-service";

const restore = (snapshot: ReturnType<Game["snapshot"]>) =>
  loadGame(snapshot, depotContent, { allowDevCommands: true });
const apply = (game: Game, command: Command) =>
  expect(game.execute(command), JSON.stringify(command)).toMatchObject({ ok: true });

function fixture(fault?: Parameters<typeof createMemorySaveStorage>[0]) {
  const storage = createMemorySaveStorage(fault);
  let id = 0;
  const saves = new SaveService(
    storage,
    depotContent,
    () => `save-${++id}`,
    () => 1000,
    () => 25,
  );
  const game = createDepotGame("saved-world", { allowDevCommands: true });
  const record = (id: string) => storage.transaction("readonly", (tx) => tx.read(id));
  return { saves, game, record, storage };
}

it("round-trips an explored and altered world and continues with the same events and hash", async () => {
  const { saves, game } = fixture();
  apply(game, { type: "dev.setInvulnerable", actor: 1, enabled: true });
  apply(game, { type: "dev.teleport", actor: 1, to: { x: 20, y: 9 } });
  for (let i = 0; i < 8; i += 1) {
    apply(game, { type: "wait", actor: 1 });
  }
  apply(game, { type: "dev.killGroup", actor: 1, scope: "hostile" });
  apply(game, { type: "dev.goto", actor: 1, location: "location.cave.2" });
  apply(game, { type: "dev.goto", actor: 1, location: "location.lab.1" });
  apply(game, { type: "dev.effect", actor: 1, effectId: "effect.haste" });
  apply(game, { type: "dev.give", actor: 1, templateId: "item.pistol", count: 1 });
  const pistol = game.state.location.entities[1]?.inventory?.items[0]?.id;
  apply(game, { type: "equip", actor: 1, slot: "hand", item: pistol! });
  const saved = await saves.save(game, "manual", "Проверка");
  expect(saved.summary.cheats).toBe(true);
  expect(game.locations.ids().every((id) => !game.locations.isDirty(id))).toBe(true);
  const resumed = await saves.load(saved.id, restore);
  expect(resumed.snapshot()).toEqual(game.snapshot());
  const imported = await saves.import(await saves.export(saved.id));
  expect((await saves.load(imported.id, restore)).snapshot()).toEqual(game.snapshot());
  for (const command of [
    { type: "wait", actor: 1 },
    { type: "move", actor: 1, direction: "east" },
    { type: "dev.goto", actor: 1, location: "location.depot" },
    { type: "wait", actor: 1 },
  ] as const) {
    expect(resumed.execute(command)).toEqual(game.execute(command));
  }
  expect(stateHash(resumed.state)).toBe(stateHash(game.state));
  expect(resumed.snapshot()).toEqual(game.snapshot());
});

it("shares untouched maps, preserves branches and collects only orphaned snapshots", async () => {
  const { saves, game, record, storage } = fixture();
  apply(game, { type: "dev.goto", actor: 1, location: "location.cave.1" });
  const first = await saves.save(game, "manual", "Первая ветка");
  expect(first.summary.saves).toBe(1);
  const base = (await record(first.id))!.locationRefs;
  apply(game, { type: "wait", actor: 1 });
  const second = await saves.save(game, "manual", "Позже");
  expect(second.summary.saves).toBe(2);
  const secondRefs = (await record(second.id))!.locationRefs;
  expect(saves.metrics?.snapshots).toBe(1);
  expect(base["location.depot"]).toBe(secondRefs["location.depot"]);
  expect(base["location.cave.1"]).not.toBe(secondRefs["location.cave.1"]);
  const branch = await saves.load(first.id, restore);
  expect(branch.state.core.statistics.saves).toBe(1);
  apply(branch, { type: "dev.reveal", actor: 1 });
  const alternative = await saves.save(branch, "manual", "Другая ветка");
  expect(alternative.summary.saves).toBe(2);
  expect(
    [...(await saves.load(first.id, restore)).state.location.explored].some((cell) => cell === 0),
  ).toBe(true);
  expect(
    [...(await saves.load(alternative.id, restore)).state.location.explored].every(
      (cell) => cell === 1,
    ),
  ).toBe(true);
  await saves.delete(first.id);
  const exists = (id: number) => storage.transaction("readonly", (tx) => tx.snapshot(id));
  expect(await exists(base["location.depot"]!)).toBeDefined();
  expect(await exists(base["location.cave.1"]!)).toBeUndefined();
  expect((await saves.load(second.id, restore)).snapshot()).toEqual(game.snapshot());
});

it("rolls back an injected storage failure and retains one quick and three auto slots", async () => {
  let abort = false;
  const { saves, game, record } = fixture((operation) => {
    if (abort && operation === "put") {
      throw new Error("Injected storage fault.");
    }
  });
  const first = await saves.save(game, "manual", "Долго живущий");
  const base = await record(first.id);
  apply(game, { type: "wait", actor: 1 });
  abort = true;
  await expect(saves.save(game, "quick")).rejects.toThrow("Injected storage fault.");
  expect(game.state.core.statistics.saves).toBe(1);
  expect(await record(first.id)).toEqual(base);
  expect((await saves.list()).map(({ id }) => id)).toEqual([first.id]);
  expect(game.locations.isDirty("location.depot")).toBe(true);
  abort = false;
  for (let i = 0; i < 6; i += 1) {
    await saves.save(game, "quick");
    await saves.save(game, "auto");
  }
  const entries = await saves.list();
  expect(entries.filter(({ kind }) => kind === "quick")).toHaveLength(1);
  expect(entries.filter(({ kind }) => kind === "auto")).toHaveLength(3);
  expect(entries.some(({ id }) => id === first.id)).toBe(true);
});

it("loads the just-queued quick save without dev mode or a cheat mark", async () => {
  const { saves } = fixture();
  const game = createDepotGame("no-cheats");
  apply(game, { type: "move", actor: 1, direction: "east" });
  const saving = saves.save(game, "quick");
  const [quick] = await saves.list();
  expect(quick).toMatchObject({ kind: "quick", summary: { cheats: false } });
  expect(quick?.id).toBe((await saving).id);
  const loaded = await saves.load(quick!.id, (snapshot) => loadGame(snapshot, depotContent));
  expect(loaded.snapshot()).toEqual(game.snapshot());
  expect(loaded.state.core.meta.cheats).toBeUndefined();
});

it("round-trips a smoky map and clears the same clouds after time passes off-map", async () => {
  const { saves, game } = fixture();
  apply(game, { type: "dev.killGroup", actor: 1, scope: "all" });
  apply(game, { type: "dev.give", actor: 1, templateId: "item.rocketLauncher", count: 1 });
  apply(game, { type: "dev.give", actor: 1, templateId: "item.rocket", count: 1 });
  const launcher = game.state.location.entities[1]?.inventory?.items.find(
    ({ templateId }) => templateId === "item.rocketLauncher",
  );
  apply(game, { type: "equip", actor: 1, slot: "hand", item: launcher!.id });
  apply(game, { type: "reload", actor: 1 });
  apply(game, { type: "reload", actor: 1 });
  apply(game, { type: "dev.teleport", actor: 1, to: { x: 19, y: 9 } });
  apply(game, { type: "fire", actor: 1, target: { x: 26, y: 9 } });
  expect(game.state.location.smoke).toBeDefined();
  const saved = await saves.save(game, "manual");
  const restored = await saves.load(saved.id, restore);
  expect(restored.snapshot()).toEqual(game.snapshot());
  const actions: Command[] = [
    { type: "dev.goto", actor: 1, location: "location.cave.1" },
    { type: "dev.advanceTime", actor: 1, ticks: SMOKE_DURATION },
    { type: "dev.goto", actor: 1, location: "location.depot" },
  ];
  for (const command of actions) {
    apply(restored, command);
    apply(game, command);
  }
  expect(restored.state.location.smoke).toBeUndefined();
  expect(restored.state.location.soot).toBeDefined();
  expect(restored.snapshot()).toEqual(game.snapshot());
});

it("migrates the old hunter brain in an inactive map and rewrites its obsolete snapshot on the next save", async () => {
  const { saves, game, storage, record } = fixture();
  apply(game, { type: "dev.goto", actor: 1, location: "location.cave.1" });
  const first = await saves.save(game, "manual");
  const stored = (await record(first.id))!;
  const oldDepot = game.snapshot().locations.find(({ id }) => id === "location.depot")!;
  const cat = Object.values(oldDepot.entities).find(
    ({ templateId }) => templateId === "creature.cat",
  )!;
  cat.brain = { ...cat.brain!, profileId: "brain.hunter" };
  await storage.transaction("readwrite", async (tx) => {
    const previousRef = await tx.addSnapshot(oldDepot);
    const header = (await tx.list()).find(({ id }) => id === first.id)!;
    const locationRefs = { ...stored.locationRefs, [oldDepot.id]: previousRef };
    await tx.put({ ...header, locationRefs }, { ...stored, locationRefs, saveVersion: 2 });
  });
  const migrated = await saves.load(first.id, restore);
  expect(migrated.locations.get(oldDepot.id)?.entities[cat.id]?.brain?.profileId).toBe("brain.cat");
  const later = await saves.save(migrated, "manual");
  expect(later.playthroughId).toBe(first.playthroughId);
  expect(saves.metrics?.snapshots).toBe(2);
  expect((await saves.load(later.id, restore)).snapshot()).toEqual(migrated.snapshot());
  expect((await saves.load(first.id, restore)).state.core.statistics.saves).toBe(1);
  expect(migrated.state.core.statistics.saves).toBe(2);
});

it("counts concurrent save requests in order and does not count exporting or importing a copy", async () => {
  const { saves, game } = fixture();
  const [first, second] = await Promise.all([
    saves.save(game, "manual"),
    saves.save(game, "quick"),
  ]);
  expect([first.summary.saves, second.summary.saves]).toEqual([1, 2]);
  const copy = await saves.import(await saves.export(first.id));
  expect(copy.summary.saves).toBe(1);
  expect(game.state.core.statistics.saves).toBe(2);
});

it("names the seed of the newest save, even when its header was written without one", async () => {
  const { saves, game, storage } = fixture();
  expect(await saves.latest()).toBeUndefined();
  const saved = await saves.save(game, "manual", "Старое");
  const { worldSeed } = game.state.core.meta;
  expect(saved.summary.seed).toBe(worldSeed);
  await storage.transaction("readwrite", async (tx) => {
    const [entry] = await tx.list();
    const { seed: _seed, ...summary } = entry!.summary;
    await tx.put({ ...entry!, summary }, (await tx.read(entry!.id))!);
  });
  expect((await saves.list())[0]?.summary.seed).toBeUndefined();
  expect(await saves.latest()).toMatchObject({ id: saved.id, summary: { seed: worldSeed } });
});
