import { expect, it } from "vitest";
import { Rng } from "../core/rng";
import { createGame } from "../game";
import { carryingCapacity, effectiveStats } from "../rules/combat";
import { inventoryWeight, itemsOnFloor, slotItem } from "../rules/items";
import type { ItemStack } from "../state/items";
import type { ContentRegistry } from "../templates";
import { asciiStart, runScenario, stateHash, testContent } from "../testing/scenario";
import type { Command } from "./command";

const point = { x: 0, y: 0 };
const objects = {
  "item.ammo": {
    id: "item.ammo",
    kind: "misc",
    stackable: true,
    weight: 500,
    nameKey: "ammo",
    descriptionKey: "ammo.description",
    glyph: { ch: "=", fg: "text" },
  },
  "item.knife": {
    id: "item.knife",
    kind: "melee",
    stackable: false,
    weight: 300,
    nameKey: "knife",
    descriptionKey: "knife.description",
    glyph: { ch: "/", fg: "text" },
    weapon: { dice: [1, 6], hitBonus: 15, verbKey: "verb.stab" },
  },
  "item.pipe": {
    id: "item.pipe",
    kind: "melee",
    stackable: false,
    weight: 1500,
    nameKey: "pipe",
    descriptionKey: "pipe.description",
    glyph: { ch: "|", fg: "text" },
    weapon: { dice: [1, 4], verbKey: "verb.hit" },
  },
  "item.jacket": {
    id: "item.jacket",
    kind: "armor",
    stackable: false,
    weight: 1200,
    nameKey: "jacket",
    descriptionKey: "jacket.description",
    glyph: { ch: "[", fg: "text" },
    protection: 2,
  },
} as const satisfies NonNullable<ContentRegistry["items"]>;

const content: ContentRegistry = {
  ...testContent,
  items: objects,
  creatures: {
    ...testContent.creatures,
    "creature.player": { id: "creature.player", speed: 100, sightRadius: 4, maxHp: 50 },
    "creature.normal": {
      id: "creature.normal",
      speed: 100,
      maxHp: 40,
      startingItems: [{ templateId: "item.jacket", count: 1 }],
    },
    "creature.fast": {
      id: "creature.fast",
      speed: 150,
      maxHp: 1,
      brain: "brain.idle",
      startingItems: [
        { templateId: "item.pipe", count: 1 },
        { templateId: "item.knife", count: 1 },
      ],
    },
  },
  brains: { "brain.idle": { behaviors: ["idle"], fleeBelow: 0 } },
};

function setup(floor: readonly ItemStack[], map = "@..", seed = "inventory", armor = false) {
  const start = asciiStart([map]);
  for (const [index, item] of floor.entries()) {
    const id = 10 + index;
    start.location.entities[id] = { id, position: point, item: { ...item, id } };
  }
  const defender = start.location.entities[2];
  if (armor && defender) {
    defender.inventory = { items: [{ id: 50, templateId: "item.jacket", count: 1 }] };
    defender.equipment = { body: 50 };
  }
  const game = createGame({ content, start, seed, allowDevCommands: true });
  const hero = () => game.state.location.entities[1]!;
  const run = (command: Command) => {
    const result = game.execute(command);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    return result.events;
  };
  return { game, hero, run };
}

it("moves a stack, merges a second stack, and rejects exceeding the strength limit atomically", () => {
  const { game, hero, run } = setup([
    { templateId: "item.ammo", count: 10 },
    { templateId: "item.ammo", count: 15 },
    { templateId: "item.ammo", count: 1 },
  ]);
  expect(run({ type: "pickUp", actor: 1, item: 10 })[0]).toMatchObject({
    type: "itemPickedUp",
    count: 10,
    at: 0,
  });
  run({ type: "pickUp", actor: 1, item: 11 });
  expect(hero().inventory?.items).toEqual([{ id: 10, templateId: "item.ammo", count: 25 }]);
  expect(itemsOnFloor(game.state.location, point).map(({ id }) => id)).toEqual([12]);
  expect(inventoryWeight(content, hero())).toBe(carryingCapacity(content, hero()));
  expect(game.state.core.time).toBe(60);
  const before = stateHash(game.state);
  expect(game.execute({ type: "pickUp", actor: 1, item: 12 })).toEqual({
    ok: false,
    reason: "command.tooHeavy",
  });
  expect(stateHash(game.state)).toBe(before);
});

it("splits with a new ID, merges subsequent drops and cannot pick another cell's item", () => {
  const { game, hero, run } = setup([{ templateId: "item.ammo", count: 9 }]);
  run({ type: "pickUp", actor: 1, item: 10 });
  expect(game.execute({ type: "drop", actor: 1, item: 10, count: 10 })).toEqual({
    ok: false,
    reason: "command.invalidCount",
  });
  expect(run({ type: "drop", actor: 1, item: 10, count: 2 })[0]).toMatchObject({
    type: "itemDropped",
    count: 2,
    at: 30,
  });
  expect(hero().inventory?.items[0]).toMatchObject({ id: 10, count: 7 });
  expect(itemsOnFloor(game.state.location, point)).toEqual([
    { id: 11, templateId: "item.ammo", count: 2 },
  ]);
  run({ type: "drop", actor: 1, item: 10 });
  expect(hero().inventory?.items).toEqual([]);
  expect(itemsOnFloor(game.state.location, point)[0]).toMatchObject({ id: 11, count: 9 });
  run({ type: "move", actor: 1, direction: "east" });
  expect(game.execute({ type: "pickUp", actor: 1, item: 11 })).toEqual({
    ok: false,
    reason: "command.noItem",
  });
});

it("uses the proper slots, replaces held equipment, and clears a slot when dropping its item", () => {
  const { game, hero, run } = setup([
    { templateId: "item.knife", count: 1 },
    { templateId: "item.pipe", count: 1 },
    { templateId: "item.jacket", count: 1 },
  ]);
  expect(game.execute({ type: "equip", actor: 1, item: 10, slot: "hand" })).toMatchObject({
    reason: "command.noItem",
  });
  for (const item of [10, 11, 12]) {
    run({ type: "pickUp", actor: 1, item });
  }
  expect(game.execute({ type: "equip", actor: 1, item: 12, slot: "hand" })).toMatchObject({
    reason: "command.wrongSlot",
  });
  run({ type: "equip", actor: 1, item: 10, slot: "hand" });
  expect(game.execute({ type: "equip", actor: 1, item: 10, slot: "hand" })).toMatchObject({
    reason: "command.alreadyEquipped",
  });
  run({ type: "equip", actor: 1, item: 11, slot: "hand" });
  run({ type: "equip", actor: 1, item: 12, slot: "body" });
  expect(hero().equipment).toEqual({ hand: 11, body: 12 });
  expect(hero().inventory?.items.map(({ id }) => id)).toEqual([10, 11, 12]);
  expect(inventoryWeight(content, hero())).toBe(3000);
  expect(effectiveStats(content, hero()).armor).toBe(2);
  run({ type: "drop", actor: 1, item: 11 });
  run({ type: "unequip", actor: 1, slot: "body" });
  expect(hero().equipment).toEqual({});
  expect(hero().inventory?.items.map(({ id }) => id)).toEqual([10, 12]);
  expect(game.state.core.time).toBe(360);
});

it("uses the knife's hit bonus and die, and subtracts a worn jacket from the same roll", () => {
  const commands = [
    { type: "pickUp", actor: 1, item: 10 },
    { type: "equip", actor: 1, item: 10, slot: "hand" },
  ] as const;
  const floor = [{ templateId: "item.knife", count: 1 }] as const;
  const rangedRoll = (seed: string) => {
    const { game } = setup(floor, "@N.", seed);
    const random = new Rng([...game.state.core.rng]);
    return random.int(1, 100);
  };
  const seed = Array.from({ length: 100 }, (_, i) => `hit-${i}`).find((candidate) => {
    const roll = rangedRoll(candidate);
    return roll > 80 && roll <= 95;
  });
  expect(seed).toBeDefined();
  const bare = setup(floor, "@N.", seed);
  const armed = setup(floor, "@N.", seed);
  const armored = setup(floor, "@N.", seed, true);
  for (const command of commands) {
    armed.run(command);
    armored.run(command);
  }
  const rng = new Rng([...armed.game.state.core.rng]);
  rng.int(1, 100);
  const damage = rng.roll(1, 6) + 1;
  const attack = { type: "attack", actor: 1, target: 2 } as const;
  expect(bare.run(attack)[0]).toMatchObject({ type: "damageTaken", quality: "graze" });
  expect(armed.run(attack)[0]).toMatchObject({
    type: "damageTaken",
    quality: "clean",
    verbKey: "verb.stab",
    amount: damage,
  });
  expect(armored.run(attack)[0]).toMatchObject({ type: "damageTaken", amount: damage - 2 });
});

it("lets an NPC equip its best weapon and transfers equipped and carried items on death", () => {
  const { game, run } = setup([], "@F.");
  const raider = () => game.state.location.entities[2]!;
  const original = raider().inventory?.items;
  expect(original).toHaveLength(2);
  const events = run({ type: "wait", actor: 1 });
  expect(events).toContainEqual(
    expect.objectContaining({ type: "itemEquipped", actor: 2, item: "item.knife" }),
  );
  expect(slotItem(raider(), "hand")?.templateId).toBe("item.knife");
  for (let turns = 0; turns < 20 && raider(); turns += 1) {
    run({ type: "attack", actor: 1, target: 2 });
  }
  expect(raider()).toBeUndefined();
  expect(itemsOnFloor(game.state.location, { x: 2, y: 0 })).toEqual([original?.[0]]);
  expect(itemsOnFloor(game.state.location, { x: 1, y: 0 })).toEqual([original?.[1]]);
  expect(game.actorAt({ x: 1, y: 0 })).toBeUndefined();
});

it("conserves stack counts and item identities across a long deterministic sequence", () => {
  const floor = [
    { templateId: "item.ammo", count: 21 },
    { templateId: "item.knife", count: 1 },
  ] as const;
  const { game, hero, run } = setup(floor);
  const random = new Rng([42, 37, 11, 2]);
  const commands: Command[] = [];
  for (let turn = 0; turn < 1500; turn += 1) {
    const carried = hero().inventory?.items ?? [];
    const ground = itemsOnFloor(game.state.location, point);
    const item = random.pick([...carried, ...ground]);
    const held = carried.some((entry) => entry.id === item.id);
    const command: Command = held
      ? { type: "drop", actor: 1, item: item.id, count: random.int(1, item.count) }
      : { type: "pickUp", actor: 1, item: item.id };
    run(command);
    commands.push(command);
    const all = [...(hero().inventory?.items ?? []), ...itemsOnFloor(game.state.location, point)];
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
    expect(
      all
        .filter(({ templateId }) => templateId === "item.ammo")
        .reduce((sum, entry) => sum + entry.count, 0),
    ).toBe(21);
    expect(all.find(({ templateId }) => templateId === "item.knife")).toMatchObject({
      id: 11,
      count: 1,
    });
  }
  expect(runScenario(setup(floor).game, commands).hash).toBe(stateHash(game.state));
});
