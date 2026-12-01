import { expect, it } from "vitest";
import { effectiveStats, hitChance } from "../rules/combat";
import { effectsScenario } from "../testing/effects";
import { stateHash } from "../testing/scenario";

const wait = { type: "wait", actor: 1 } as const;
const poison = { type: "dev.effect", actor: 1, effectId: "effect.poison" } as const;
const focus = { type: "usePsi", actor: 1, ability: "psi.focus" } as const;
const push = { type: "usePsi", actor: 1, ability: "psi.push", target: 2 } as const;

it.each([50, 100, 200])("ticks and expires at the same times at speed %s", (speed) => {
  const { run, hero, game } = effectsScenario(["@.."], "poison", speed);
  run(poison);
  const events = [];
  while (game.state.core.time < 300) {
    events.push(...run(wait));
  }
  expect(events.filter(({ type }) => type === "effectDamage").map(({ at }) => at)).toEqual([
    100, 200, 300,
  ]);
  expect(events.find(({ type }) => type === "effectExpired")?.at).toBe(300);
  expect(hero().health?.hp).toBe(24);
  expect(hero().effects).toEqual([]);
});

it("ticks before the next actor at the same time and stops the queue on hero death", () => {
  const { run, game } = effectsScenario(["@.N"]);
  run({ type: "dev.setHealth", actor: 1, target: 1, hp: 1 });
  run(poison);
  expect(run(wait).map(({ type, at }) => [type, at])).toEqual([
    ["actorWaited", 0],
    ["actorWaited", 0],
    ["effectDamage", 100],
    ["actorDied", 100],
    ["playerDied", 100],
  ]);
  expect(game.state.location.entities[1]).toBeUndefined();
  expect(game.state.core.time).toBe(100);
  expect(game.execute(wait)).toEqual({ ok: false, reason: "command.playerDead" });
});

it("refreshes duration without resetting periodic cadence and caps stacks", () => {
  const { run, hero } = effectsScenario(["@.."]);
  run(poison);
  run({ type: "dev.advanceTime", actor: 1, ticks: 50 });
  run(poison);
  run(poison);
  expect(hero().effects?.[0]).toMatchObject({ stacks: 2, expiresAt: 350, nextTickAt: 100 });
  const events = run({ type: "dev.advanceTime", actor: 1, ticks: 300 });
  expect(events.filter(({ type }) => type === "effectDamage")).toHaveLength(3);
  expect(hero().health?.hp).toBe(18);
});

it("charges faster turns before haste expires, applies fatigue, then restores speed", () => {
  const { game, run, hero, content } = effectsScenario(["@.."]);
  const haste = { type: "dev.effect", actor: 1, effectId: "effect.haste" } as const;
  run(haste);
  run(wait);
  expect(game.state.core.time).toBe(50);
  run(haste);
  expect(hero().effects?.[0]).toMatchObject({ stacks: 1, expiresAt: 250 });
  const fast = [];
  for (let i = 0; i < 4; i += 1) {
    fast.push(...run(wait));
  }
  expect(fast.filter(({ type }) => type === "actorWaited").map(({ at }) => at)).toEqual([
    50, 100, 150, 200,
  ]);
  expect(fast.slice(-2).map(({ type, at }) => [type, at])).toEqual([
    ["effectExpired", 250],
    ["effectApplied", 250],
  ]);
  expect(effectiveStats(content, hero()).speed).toBe(50);
  run(wait);
  expect(game.state.core.time).toBe(450);
  expect(effectiveStats(content, hero()).speed).toBe(100);
  run(wait);
  expect(game.state.core.time).toBe(550);
});

it("spends and regenerates Psi and adds focus to the same accuracy formula", () => {
  const { game, run, hero, content } = effectsScenario(["@.."]);
  const plain = effectiveStats(content, hero());
  expect(hero().psi?.points).toBe(20);
  run(focus);
  expect(hero().psi?.points).toBe(16);
  const defender = { ...plain, dexterity: plain.dexterity + 3 };
  expect(hitChance(effectiveStats(content, hero()), defender) - hitChance(plain, defender)).toBe(
    20,
  );
  run({ type: "dev.advanceTime", actor: 1, ticks: 150 });
  expect(hero().psi?.points).toBe(17);
  run({ type: "dev.advanceTime", actor: 1, ticks: 1500 });
  expect(hero().psi).toEqual({ points: 20, recovery: 0 });
  run({ type: "dev.setPsi", actor: 1, points: 3 });
  const before = stateHash(game.state);
  expect(game.execute(focus)).toEqual({ ok: false, reason: "command.lowPsi" });
  expect(stateHash(game.state)).toBe(before);
});

it.each([
  [".@.N.#.", 4],
  [".@.NN..", 3],
  [".@.N...", 5],
] as const)("pushes the target up to the first obstruction on %s", (map, x) => {
  const { game, run, hero } = effectsScenario([map]);
  run(push);
  expect(game.state.location.entities[2]?.position).toEqual({ x, y: 0 });
  expect(game.actorAt({ x, y: 0 })).toBe(2);
  expect(game.state.location.entities[2]?.health?.hp).toBe(16);
  expect(hero().psi?.points).toBe(14);
});

it("rejects actor targets behind walls and supports a cell-targeted ability", () => {
  const { game } = effectsScenario(["@.#N.."]);
  expect(game.execute(push)).toEqual({ ok: false, reason: "command.psiBlocked" });
  const open = effectsScenario(["@.N.."]);
  open.run({ type: "usePsi", actor: 1, ability: "psi.cell", target: { x: 2, y: 0 } });
  expect(open.game.state.location.entities[2]?.health?.hp).toBe(18);
});

it("casts an actor-oriented ability at empty cells and wall faces while preserving line of sight", () => {
  const { game, hero, run } = effectsScenario(["@.#.."]);
  const cast = (x: number) => ({ ...push, target: { x, y: 0 } });
  for (const x of [1, 2]) {
    expect(run(cast(x))).toContainEqual(
      expect.objectContaining({ type: "psiUsed", target: { x, y: 0 } }),
    );
  }
  expect(hero().psi?.points).toBe(9);
  const before = stateHash(game.state);
  expect(game.execute(cast(3))).toEqual({ ok: false, reason: "command.psiBlocked" });
  expect(stateHash(game.state)).toBe(before);
});

it("pushes a ground item away from the caster when aiming at its cell", () => {
  const { game, run, hero } = effectsScenario(["@.....#"]);
  run({ type: "dev.give", actor: 1, templateId: "item.kit", count: 1 });
  run({ type: "move", actor: 1, direction: "east" });
  run({ type: "drop", actor: 1, item: hero().inventory!.items[0]!.id, count: 1 });
  run({ type: "move", actor: 1, direction: "west" });
  run({ ...push, target: { x: 1, y: 0 } });
  expect(Object.values(game.state.location.entities).find(({ item }) => item)?.position).toEqual({
    x: 5,
    y: 0,
  });
});

it("heals to the maximum while consuming exactly one item per use", () => {
  const { game, hero, run } = effectsScenario(["@."]);
  run({ type: "dev.give", actor: 1, templateId: "item.kit", count: 2 });
  const id = hero().inventory?.items[0]?.id ?? 0;
  run({ type: "dev.setHealth", actor: 1, target: 1, hp: 25 });
  expect(run({ type: "use", actor: 1, item: id })).toContainEqual(
    expect.objectContaining({ type: "actorHealed", amount: 5 }),
  );
  expect(hero().health?.hp).toBe(30);
  expect(hero().inventory?.items[0]?.count).toBe(1);
  run({ type: "use", actor: 1, item: id });
  expect(hero().inventory?.items).toEqual([]);
  expect(game.execute({ type: "use", actor: 1, item: id })).toEqual({
    ok: false,
    reason: "command.noItem",
  });
});

it("lets an NPC use a stimulant and apply its on-hit effect through regular turns", () => {
  const { game, run } = effectsScenario(["@F..."]);
  expect(run(wait)).toContainEqual(
    expect.objectContaining({ type: "itemUsed", actor: 2, item: "item.stim" }),
  );
  expect(game.state.location.entities[2]?.effects?.[0]?.effectId).toBe("effect.haste");
  const events = run(wait);
  expect(events).toContainEqual(
    expect.objectContaining({ type: "effectApplied", actor: 1, effectId: "effect.poison" }),
  );
});
