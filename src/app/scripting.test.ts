import { expect, it } from "vitest";
import { depot, depotContent, doorTiles } from "../content/depot";
import { basementTags } from "../content/objects";
import { basementExit, basementLocation, depotWorld } from "../content/world";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { resolveBump } from "../sim/commands/resolve-bump";
import { cellIndex } from "../sim/core/grid";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { doorAt, exitAt } from "../sim/rules/terrain";
import { encodeSave } from "../sim/save/codec";
import type { Trigger } from "../sim/script/types";
import { validateMapScripts, validateObjectScripts } from "../sim/script/validate";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { buildStart } from "../sim/world/build-location";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createMemorySaveStorage } from "./memory-save-storage";
import { createDepotGame } from "./new-game";
import { SaveService } from "./save-service";
import { addBasementToSave } from "./upgrade-depot-save";

const actor = 1;
const entrance = { x: 7, y: 5 };
const gates = { x: 14, y: 5 };
const hero = { actor } as const;
const options = { allowDevCommands: true };
const factory = (seed: string) => createDepotGame(seed, options);

function execute(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(`${JSON.stringify(command)}: ${result.reason}`);
  }
  return result.events;
}

function setupBasement(game: Game): Command[] {
  const commands: Command[] = [
    { ...hero, type: "dev.goto", location: "location.wastes" },
    { ...hero, type: "dev.teleport", to: basementExit.position },
    { ...hero, type: "travel" },
    { ...hero, type: "dev.setInvulnerable", enabled: true },
  ];
  commands.forEach((command) => execute(game, command));
  return commands;
}

function runBasement(game: Game): Command[] {
  const commands = setupBasement(game);
  function step(command: Command) {
    commands.push(command);
    return execute(game, command);
  }
  const guard = Object.values(game.state.location.entities).find(
    ({ tag }) => tag === basementTags.guard,
  )!;
  expect(guard.inventory?.items.map(({ templateId }) => templateId)).toContain("item.labKey");
  expect(doorAt(game.state.location, entrance)).toMatchObject({ locked: true, open: false });
  step({ ...hero, type: "dev.teleport", to: { x: 6, y: 5 } });
  const unlock = () => resolveBump(game.state, depotContent, game.actorAt, actor, "east");
  expect(unlock().type).toBe("interact");
  const time = game.state.core.time;
  expect(game.execute(unlock())).toMatchObject({
    ok: false,
    messageKey: "script.basement.keyRequired",
  });
  expect(game.state.core.time).toBe(time);
  expect(step({ ...hero, type: "dev.setHealth", target: guard.id, hp: 0 })).toContainEqual(
    expect.objectContaining({ type: "triggered", trigger: "basement.guard" }),
  );
  const key = Object.values(game.state.location.entities).find(
    ({ item }) => item?.templateId === "item.labKey",
  )!;
  step({ ...hero, type: "dev.teleport", to: key.position! });
  step({ ...hero, type: "pickUp", item: key.id });
  step({ ...hero, type: "dev.teleport", to: { x: 6, y: 5 } });
  expect(step(unlock()).map(({ type }) => type)).toEqual([
    "interacted",
    "doorLockChanged",
    "doorOpened",
    "scriptMessage",
  ]);
  expect(doorAt(game.state.location, entrance)).toMatchObject({ open: true });
  step({ ...hero, type: "dev.teleport", to: { x: 10, y: 5 } });
  const lever = Object.values(game.state.location.entities).find(
    ({ object }) => object === "object.labLever",
  )!;
  const interact = { ...hero, type: "interact", target: lever.id } as const;
  expect(step(interact).some(({ type }) => type === "doorOpened")).toBe(true);
  expect(doorAt(game.state.location, gates)).toMatchObject({ open: true });
  expect(game.execute(interact)).toMatchObject({
    ok: false,
    messageKey: "script.basement.leverUsed",
  });

  step({ ...hero, type: "dev.teleport", to: { x: 16, y: 5 } });
  const result = step({ ...hero, type: "move", direction: "east" });
  const spawned = result.filter((event) => event.type === "actorSpawned");
  expect(spawned).toHaveLength(2);
  for (const { actor: id } of spawned) {
    const entity = game.state.location.entities[id];
    expect(entity?.templateId).toBe("creature.rat");
    expect(game.actorAt(entity!.position!)).toBe(id);
  }
  expect(game.state.core.log).toContainEqual(
    expect.objectContaining({
      key: "script.basement.ambush",
      priority: "important",
    }),
  );
  return commands;
}

it("runs the authored basement and reproduces the script and RNG state through a replay", () => {
  const recording = recordGame(factory("basement"));
  const commands = runBasement(recording.game);
  const extras: Command[] = [
    { ...hero, type: "dev.setFlag", key: "basement.test", value: 17 },
    { ...hero, type: "dev.trigger", trigger: "basement.ambush" },
  ];
  extras.forEach((command) => execute(recording.game, command));
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay?.commands).toEqual([...commands, ...extras]);
  expect(replayScenario(factory, replay!).hash).toBe(stateHash(recording.game.state));
  const clean = factory("basement");
  expect(runBasement(clean)).toEqual(commands);
  expect(clean.state.core.rng).toEqual(recording.game.state.core.rng);
});

it("keeps once triggers, objects and flags in the save and allows the chest to be opened once", async () => {
  const game = factory("basement-round-trip");
  runBasement(game);
  const saves = new SaveService(
    createMemorySaveStorage(),
    depotContent,
    () => crypto.randomUUID(),
    () => 0,
    () => 0,
  );
  const saved = await saves.save(game, "manual", "Подвал");
  const imported = await saves.import(await saves.export(saved.id));
  const restored = await saves.load(imported.id, (snapshot) =>
    loadGame(snapshot, depotContent, options),
  );
  expect(restored.snapshot()).toEqual(game.snapshot());
  expect(restored.state.core.flags).toMatchObject({ "basement.lever": true });
  execute(restored, { ...hero, type: "dev.goto", location: "location.wastes" });
  execute(restored, { ...hero, type: "dev.goto", location: basementLocation.id });
  execute(restored, { ...hero, type: "dev.teleport", to: { x: 16, y: 5 } });
  expect(execute(restored, { ...hero, type: "move", direction: "east" })).not.toContainEqual(
    expect.objectContaining({ type: "actorSpawned" }),
  );
  execute(restored, { ...hero, type: "dev.teleport", to: { x: 22, y: 4 } });
  const chest = Object.values(restored.state.location.entities).find(
    ({ object }) => object === "object.labChest",
  )!;
  const command = { ...hero, type: "interact", target: chest.id } as const;
  const reward = execute(restored, command);
  expect(
    reward
      .filter((event) => event.actor === actor && event.type !== "noiseHeard")
      .map(({ type }) => type),
  ).toEqual([
    "interacted",
    "scriptItemChanged",
    "xpGained",
    "levelUp",
    "memoOpened",
    "flagSet",
    "scriptMessage",
  ]);
  expect(restored.execute(command)).toMatchObject({
    ok: false,
    messageKey: "script.basement.chestEmpty",
  });
  expect(
    restored.state.location.entities[actor]?.inventory?.items.filter(
      ({ templateId }) => templateId === "item.medkit",
    ),
  ).toHaveLength(1);
});

it("evaluates nested conditions and applies script effects through the regular reactors", () => {
  const marker = { x: 13, y: 10 };
  const door = { ...doorTiles, position: { x: 16, y: 10 }, open: false, tag: "test.door" } as const;
  const triggers: Trigger[] = [
    {
      id: "entry",
      on: { type: "locationEntered" },
      do: [
        { type: "setFlag", key: "enabled", value: true },
        { type: "setDoor", tag: door.tag, locked: true },
      ],
    },
    {
      id: "marker",
      on: { type: "enterCell", position: marker, playerOnly: true },
      once: true,
      if: {
        type: "all",
        of: [
          { type: "flag", key: "enabled", equals: true },
          { type: "stat", stat: "strength", atLeast: 6 },
          { type: "hasItem", item: "item.knife", count: 1 },
          {
            type: "any",
            of: [
              { type: "stat", stat: "strength", atLeast: 10 },
              { type: "not", of: { type: "flag", key: "unused", equals: false } },
            ],
          },
        ],
      },
      do: [
        { type: "takeItem", item: "item.knife" },
        { type: "giveItem", item: "item.medkit" },
        { type: "giveXp", amount: 50 },
        { type: "setDoor", tag: door.tag, open: true },
        { type: "applyEffect", effect: "effect.focus", duration: 500 },
        { type: "learnWeakness", creature: "creature.mutant", zone: "head" },
        { type: "message", textKey: "script.basement.chestOpened" },
      ],
    },
    {
      id: "pickup",
      on: { type: "itemPickedUp", item: "item.knife" },
      do: [{ type: "setFlag", key: "picked.up", value: true }],
    },
  ];
  const start = buildStart({
    ...depot,
    doors: [door],
    actors: [],
    triggers,
    floorItems: [{ templateId: "item.knife", position: depot.player.position, count: 1 }],
  });
  const traces: string[] = [];
  const game = createGame({
    ...options,
    content: depotContent,
    start,
    seed: "script",
    debug: {
      report() {},
      trace: (channel, message) => {
        if (channel === "script") {
          traces.push(message().key);
        }
      },
    },
  });
  expect(doorAt(game.state.location, door.position)?.locked).toBe(true);
  expect(
    execute(game, { ...hero, type: "dev.teleport", to: marker }).map(({ type }) => type),
  ).toEqual(["actorMoved"]);
  execute(game, { ...hero, type: "dev.teleport", to: depot.player.position });
  const item = Object.values(game.state.location.entities).find(({ item }) => !!item)!;
  execute(game, { ...hero, type: "pickUp", item: item.id });
  execute(game, { ...hero, type: "equip", item: item.id, slot: "hand" });
  expect(game.state.core.flags).toEqual({ enabled: true, "picked.up": true });
  const result = execute(game, { ...hero, type: "move", direction: "east" });
  expect(result.filter(({ type }) => type !== "noiseEmitted").map(({ type }) => type)).toEqual([
    "actorMoved",
    "triggered",
    "scriptItemChanged",
    "scriptItemChanged",
    "xpGained",
    "levelUp",
    "memoOpened",
    "doorLockChanged",
    "doorOpened",
    "effectApplied",
    "weaknessLearned",
    "memoOpened",
    "scriptMessage",
  ]);
  const player = game.state.location.entities[actor]!;
  expect(player.equipment?.hand).toBeUndefined();
  expect(player.effects).toContainEqual(
    expect.objectContaining({ effectId: "effect.focus", expiresAt: 590 }),
  );
  expect(player.inventory?.items.map(({ templateId }) => templateId)).toEqual(["item.medkit"]);
  expect(game.state.core.knownZones?.["creature.mutant"]).toEqual(["head"]);
  expect(game.state.core.log).toContainEqual(expect.objectContaining({ key: "log.levelUp" }));
  expect(doorAt(game.state.location, door.position)?.open).toBe(true);
  expect(traces).toEqual(
    expect.arrayContaining([
      "dev.trace.script.trigger",
      "dev.trace.script.condition",
      "dev.trace.script.effect",
    ]),
  );
});

it("renders the lever, its hover name, and an ambush notice that blocks repeated movement", () => {
  const game = factory("basement-ui");
  setupBasement(game);
  execute(game, { ...hero, type: "dev.killGroup", scope: "all" });
  execute(game, { ...hero, type: "dev.teleport", to: { x: 6, y: 5 } });
  const term = new MemoryTerminal(80, 28);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(
    createWorldScreen(stack, game, depotContent, createTranslator("ru", ruMessages, ruLexicon)),
  );
  // The guard's key lies underfoot and the door is beside: the hero asks where.
  stack.handle({ type: "interact" });
  expect(term.toText()).toContain("Пробел — здесь");
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Нужен ключ от подвала");
  execute(game, { ...hero, type: "dev.give", templateId: "item.labKey", count: 1 });
  stack.handle({ type: "interact" });
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Ключ подошёл");
  execute(game, { ...hero, type: "dev.teleport", to: { x: 10, y: 5 } });
  stack.requestRender();
  const cursor = term
    .toText()
    .split("\n")
    .flatMap((line, y) => (line.includes("/") ? [{ x: line.indexOf("/"), y }] : []))
    .find((cell) => term.cellAt(cell.x, cell.y)?.fg === "psi")!;
  expect(cursor).toBeDefined();
  stack.handle({ type: "pointer", kind: "move", cell: cursor });
  expect(term.toText()).toContain("Рычаг ворот");
  execute(game, { ...hero, type: "dev.teleport", to: { x: 10, y: 4 } });
  stack.handle({ type: "interact" });
  expect(doorAt(game.state.location, gates)?.open).toBe(true);
  execute(game, { ...hero, type: "dev.teleport", to: { x: 16, y: 5 } });
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Крысы бросаются");
  expect(term.toText()).toContain("Пробел");
  const time = game.state.core.time;
  stack.handle({ type: "move", direction: "east", repeat: true });
  expect(game.state.core.time).toBe(time);
  stack.handle({ type: "wait" });
  stack.handle({ type: "wait" });
  expect(term.toText()).not.toContain("Пробел");
  expect(game.state.core.time).toBe(time);
});

it("validates the authored script localization and all cross-references", () => {
  const keyExists = (key: string) =>
    Object.hasOwn(ruMessages, key) || Object.hasOwn(ruLexicon.nouns, key);
  validateObjectScripts(depotContent, keyExists);
  for (const { source } of depotWorld) {
    if (source.kind === "map") {
      validateMapScripts(depotContent, source.map, keyExists);
    }
  }
  expect(keyExists("creature.labGuard.name")).toBe(true);
  expect(keyExists("item.labKey.name")).toBe(true);
  expect(keyExists("item.labKey.description")).toBe(true);
});

it.each([
  [{ type: "spawn", creature: "creature.rat", at: "unknown" }, /unknown spawn zone/u],
  [{ type: "setDoor", tag: "unknown", open: true }, /unknown door tag/u],
  [{ type: "message", textKey: "unknown" }, /unknown message key/u],
  [{ type: "unknown" }, /unknown effect/u],
])("reports an invalid effect %j", (effect, error) => {
  const trigger = { id: "test", on: { type: "locationEntered" }, do: [effect] } as Trigger;
  expect(() =>
    // Only the name of the storeroom lock exists: everything else is unknown.
    validateMapScripts(
      depotContent,
      { ...depot, triggers: [trigger] },
      (key) => key === "door.depotCloset.name",
    ),
  ).toThrow(error);
});

it("imports a version-four world after adding the entrance without losing the visited map", async () => {
  const game = factory("legacy-basement");
  execute(game, { ...hero, type: "dev.goto", location: "location.wastes" });
  const snapshot = game.snapshot();
  const world = snapshot.core.world!;
  delete world.npcs;
  delete world.offstage;
  delete world.appointments;
  delete world.locations[basementLocation.id];
  const wastes = snapshot.locations.find(({ id }) => id === "location.wastes")!;
  const index = cellIndex(basementExit.position, wastes.width);
  delete wastes.exits![index];
  world.locations[wastes.id] = {
    ...world.locations[wastes.id]!,
    exits: world.locations[wastes.id]!.exits.filter(
      ({ destination }) => destination !== basementLocation.id,
    ),
  };
  const saves = new SaveService(
    createMemorySaveStorage(),
    depotContent,
    () => crypto.randomUUID(),
    () => 0,
    () => 0,
    undefined,
    addBasementToSave,
  );
  const saved = await saves.import(
    encodeSave("старый сейв", snapshot).replace(/"saveVersion":\d+/u, '"saveVersion":4'),
  );
  const restored = await saves.load(saved.id, (snapshot) =>
    loadGame(snapshot, depotContent, options),
  );
  expect(restored.state.location.explored).toEqual(wastes.explored);
  expect(exitAt(restored.state.location, basementExit.position)).toEqual(basementExit);
  execute(restored, { ...hero, type: "dev.teleport", to: basementExit.position });
  execute(restored, { ...hero, type: "travel" });
  expect(restored.state.location.id).toBe(basementLocation.id);
});
