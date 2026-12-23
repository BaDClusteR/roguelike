import { expect, it } from "vitest";
import { chebyshevDistance } from "../core/geometry";
import { attackProfile } from "../rules/combat";
import { heldGun, inventoryWeight, itemsOnFloor } from "../rules/items";
import { rangedContent, rangedScenario } from "../testing/ranged";
import { stateHash } from "../testing/scenario";

const actor = 1;
const reload = { type: "reload", actor } as const;
const wait = { type: "wait", actor } as const;

it("loads only compatible rounds, conserves their mass, and charges different action costs", () => {
  const { game, run } = rangedScenario(["@......"], { player: { reserve: 4, shells: 3 } });
  const hero = () => game.state.location.entities[actor]!;
  const gun = () => heldGun(rangedContent, hero())?.item;
  const shot = { type: "fire", actor, target: { x: 2, y: 0 } } as const;
  const before = stateHash(game.state);
  expect(game.execute(shot)).toEqual({ ok: false, reason: "command.emptyMagazine" });
  expect(stateHash(game.state)).toBe(before);
  const weight = inventoryWeight(rangedContent, hero());
  expect(run(reload)[0]).toMatchObject({ type: "weaponReloaded", count: 3, loaded: 3 });
  expect(game.state.core.time).toBe(220);
  expect(inventoryWeight(rangedContent, hero())).toBe(weight);
  expect(game.execute(reload)).toEqual({ ok: false, reason: "command.magazineFull" });
  expect(run(shot)[0]).toMatchObject({ type: "shotFired", impact: { kind: "cell" } });
  expect(gun()?.loaded).toBe(2);
  expect(game.state.core.time).toBe(295);
  expect(inventoryWeight(rangedContent, hero())).toBe(weight - 10);
  expect(hero().inventory?.items.find(({ templateId }) => templateId === "item.shell")?.count).toBe(
    3,
  );
  run(reload);
  expect(gun()?.loaded).toBe(3);
  expect(hero().inventory?.items.some(({ templateId }) => templateId === "item.round")).toBe(false);
  run(shot);
  expect(game.execute(reload)).toEqual({ ok: false, reason: "command.noAmmo" });
});

it("keeps the loaded magazine on the same item through dropping and picking up", () => {
  const { game, run } = rangedScenario(["@.."], { player: { loaded: 2 } });
  run({ type: "drop", actor, item: 20 });
  expect(itemsOnFloor(game.state.location, { x: 0, y: 0 })[0]).toMatchObject({ id: 20, loaded: 2 });
  run({ type: "pickUp", actor, item: 20 });
  run({ type: "equip", actor, item: 20, slot: "hand" });
  expect(heldGun(rangedContent, game.state.location.entities[actor]!)?.item.loaded).toBe(2);
});

it.each([false, true])("returns rounds to inventory when unloaded by item ID: %s", (selected) => {
  const { game, run } = rangedScenario(["@.."], {
    player: { loaded: 3, reserve: selected ? 4 : 0, shells: 1 },
  });
  const hero = () => game.state.location.entities[actor]!;
  const weight = inventoryWeight(rangedContent, hero());
  if (selected) {
    run({ type: "unequip", actor, slot: "hand" });
  }
  const nextId = game.state.core.nextId;
  const command = selected
    ? ({ type: "unload", actor, item: 20 } as const)
    : ({ type: "unload", actor } as const);
  expect(run(command)[0]).toMatchObject({ type: "weaponUnloaded", count: 3, loaded: 0 });
  expect(hero().inventory?.items.find(({ templateId }) => templateId === "item.round")?.count).toBe(
    selected ? 7 : 3,
  );
  expect(hero().inventory?.items.find(({ templateId }) => templateId === "item.shell")?.count).toBe(
    1,
  );
  expect(inventoryWeight(rangedContent, hero())).toBe(weight);
  expect(game.state.core.nextId).toBe(selected ? nextId : nextId + 1);
  const before = stateHash(game.state);
  expect(game.execute(command)).toEqual({ ok: false, reason: "command.emptyMagazine" });
  expect(stateHash(game.state)).toBe(before);
});

it("stops on an opaque wall and spends the round without rolling against the hidden actor", () => {
  const { game, run } = rangedScenario(["@.#N."], { player: { loaded: 1 } });
  const rng = [...game.state.core.rng];
  const events = run({ type: "fire", actor, target: 2 });
  expect(events[0]).toMatchObject({
    type: "shotFired",
    trajectory: [
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ],
    impact: { kind: "terrain", position: { x: 2, y: 0 } },
  });
  expect(events.map(({ type }) => type)).not.toContain("damageTaken");
  expect(game.state.location.entities[2]?.health?.hp).toBe(40);
  expect(game.state.core.rng).toEqual(rng);
  expect(heldGun(rangedContent, game.state.location.entities[actor]!)?.item.loaded).toBe(0);
});

it("checks the first actor instead of the selected target across transparent rubble", () => {
  const { game, run } = rangedScenario(["@+N.N"], { player: { loaded: 1 } });
  const events = run({ type: "fire", actor, target: 3 });
  expect(events[0]).toMatchObject({
    type: "shotFired",
    trajectory: [
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ],
    impact: { kind: "actor", target: 2 },
  });
  expect(events[1]).toMatchObject({ target: { id: 2 } });
  expect(["damageTaken", "attackMissed"]).toContain(events[1]?.type);
  expect(game.state.location.entities[3]?.health?.hp).toBe(40);
});

it("reduces accuracy by distance, hardly ever hits past the range and rejects beyond twice it", () => {
  const { game, run } = rangedScenario(["@..........N"], { player: { loaded: 3 } });
  const shooter = game.state.location.entities[actor]!;
  const { weapon } = rangedContent.items["item.gun"];
  expect(attackProfile(rangedContent, shooter, shooter, weapon, 1).clean).toBe(90);
  expect(attackProfile(rangedContent, shooter, shooter, weapon, 2).clean).toBe(90);
  expect(attackProfile(rangedContent, shooter, shooter, weapon, 5).clean).toBe(66);
  // Past the range a shot still goes, with a chance near nothing.
  expect(attackProfile(rangedContent, shooter, shooter, weapon, 7)).toMatchObject({
    clean: 2,
    critical: 0,
    graze: 1,
    miss: 97,
  });
  const before = stateHash(game.state);
  expect(game.execute({ type: "fire", actor, target: 2 })).toEqual({
    ok: false,
    reason: "command.outOfRange",
  });
  expect(game.execute({ type: "fire", actor, target: { x: -1, y: 0 } })).toEqual({
    ok: false,
    reason: "command.outsideMap",
  });
  expect(stateHash(game.state)).toBe(before);
  expect(run({ type: "fire", actor, target: { x: 5, y: 0 } })[0]).toMatchObject({
    type: "shotFired",
    impact: { position: { x: 5, y: 0 } },
  });
});

it("uses ranged fire and reload in the regular NPC turn queue", () => {
  const { game, run } = rangedScenario(["@...F.."], { shooter: { loaded: 1, reserve: 3 } });
  const events = run(wait);
  expect(events).toContainEqual(expect.objectContaining({ type: "shotFired", actor: 2, at: 0 }));
  expect(events).toContainEqual(
    expect.objectContaining({ type: "weaponReloaded", actor: 2, at: 75, count: 3 }),
  );
  expect(game.state.location.entities[2]?.actor?.nextActAt).toBe(295);
});

it("backs away up close while armed and falls back to melee when ammunition runs out", () => {
  const map = [".........", "...@F....", "........."];
  const armed = rangedScenario(map, { shooter: { loaded: 2 } });
  expect(armed.run(wait)).toContainEqual(expect.objectContaining({ type: "actorMoved", actor: 2 }));
  const { entities } = armed.game.state.location;
  expect(chebyshevDistance(entities[1]!.position!, entities[2]!.position!)).toBeGreaterThan(1);
  const empty = rangedScenario(map);
  const events = empty.run(wait);
  expect(
    events.some(
      (event) =>
        (event.type === "attackMissed" || event.type === "damageTaken") && event.actor === 2,
    ),
  ).toBe(true);
  expect(events.map(({ type }) => type)).not.toContain("weaponReloaded");
});

it("sidesteps an intervening actor before shooting", () => {
  const { run } = rangedScenario([".......", "@.N.F..", "......."], { shooter: { loaded: 2 } });
  const first = run(wait);
  expect(first).toContainEqual(expect.objectContaining({ type: "actorMoved", actor: 3 }));
  expect(first.map(({ type }) => type)).not.toContain("shotFired");
  const second = run(wait);
  expect(second).toContainEqual(
    expect.objectContaining({
      type: "shotFired",
      actor: 3,
      impact: expect.objectContaining({ target: actor }),
    }),
  );
});
