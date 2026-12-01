import { expect, it } from "vitest";
import { runReactors } from "../events/reactors";
import { carryingCapacity, combatSummary, maximumHealth } from "../rules/combat";
import { progressionSummary } from "../rules/progression";
import { psiMaximum } from "../rules/psi";
import { createState } from "../state/create-state";
import type { ContentRegistry } from "../templates";
import { combatContent, encounter, encounterStart } from "../testing/encounter";
import { stateHash } from "../testing/scenario";

const rules = { thresholds: [0, 10, 35, 80], pointsPerLevel: 2 };
const player = {
  ...combatContent.creatures["creature.player"]!,
  id: "creature.player",
  stats: { strength: 6, dexterity: 7, intelligence: 5, armor: 0 },
  psiAbilities: ["psi.focus"],
  naturalWeapon: { dice: [1, 1], hitBonus: 100, verbKey: "verb.hit" },
} as const;
const content: ContentRegistry = {
  ...combatContent,
  progression: rules,
  creatures: {
    ...combatContent.creatures,
    "creature.player": player,
    "creature.hunter": { ...combatContent.creatures["creature.hunter"]!, xp: 10 },
    "creature.rival": { ...combatContent.creatures["creature.rival"]!, xp: 25 },
  },
};

it("awards each crossed threshold and derives health, melee power, accuracy, Psi and capacity from training", () => {
  const training: ContentRegistry = {
    ...content,
    creatures: {
      ...content.creatures,
      "creature.player": { ...player, naturalWeapon: { ...player.naturalWeapon, hitBonus: 0 } },
    },
  };
  const game = encounter(["@."], { content: training, allowDevCommands: true });
  const hero = () => game.state.location.entities[1]!;
  const points = () => progressionSummary(rules, hero().progression!);
  const spend = (attribute: "strength" | "dexterity" | "intelligence") =>
    game.execute({ type: "spendSkillPoint", actor: 1, attribute });
  const before = stateHash(game.state);
  expect(spend("strength")).toEqual({ ok: false, reason: "command.noSkillPoints" });
  expect(stateHash(game.state)).toBe(before);
  expect(game.execute({ type: "dev.giveXp", actor: 1, amount: 35 })).toEqual({
    ok: true,
    events: [
      { type: "xpGained", actor: 1, at: 0, amount: 35 },
      { type: "levelUp", actor: 1, at: 0, level: 2, points: 2 },
      { type: "levelUp", actor: 1, at: 0, level: 3, points: 2 },
    ],
  });
  expect(points()).toMatchObject({ level: 3, unspent: 4, next: 80 });
  expect(game.execute({ type: "dev.setHealth", actor: 1, target: 1, hp: 35 }).ok).toBe(true);
  const base = combatSummary(training, hero());
  const capacity = carryingCapacity(training, hero());
  const maximum = maximumHealth(training, hero())!;
  expect(spend("strength").ok).toBe(true);
  expect(spend("dexterity").ok).toBe(true);
  expect(spend("intelligence").ok).toBe(true);
  expect(game.state.core.time).toBe(0);
  expect(points().unspent).toBe(1);
  const trained = combatSummary(training, hero());
  expect(trained.maxDamage).toBe(base.maxDamage + 1);
  expect(trained.accuracy).toBe(base.accuracy + 4);
  expect(maximumHealth(training, hero())).toBe(maximum + 2);
  expect(hero().health?.hp).toBe(37);
  expect(carryingCapacity(training, hero())).toBe(capacity + 2500);
  expect(psiMaximum(trained.intelligence)).toBe(psiMaximum(base.intelligence) + 4);
  expect(game.execute({ type: "dev.setLevel", actor: 1, level: 2 }).ok).toBe(true);
  expect(points()).toMatchObject({ level: 2, xp: 10, unspent: 0 });
  expect(hero().progression?.allocation).toEqual(["strength", "dexterity"]);
  expect(game.execute({ type: "dev.setLevel", actor: 1, level: 20 })).toEqual({
    ok: false,
    reason: "command.invalidLevel",
  });
});

it("credits the killer and grants no combat experience for a console kill or a fight between NPCs", () => {
  const game = encounter(["@H...."], { content, allowDevCommands: true });
  expect(game.execute({ type: "dev.setHealth", actor: 1, target: 2, hp: 1 }).ok).toBe(true);
  const hit = game.execute({ type: "attack", actor: 1, target: 2 });
  expect(hit).toMatchObject({
    ok: true,
    events: [
      { type: "damageTaken" },
      { type: "actorDied", actor: 2, killer: 1 },
      { type: "xpGained", actor: 1, amount: 10 },
      { type: "levelUp", actor: 1, level: 2 },
    ],
  });
  const remote = encounter(["@................HV"], { content, allowDevCommands: true });
  expect(remote.execute({ type: "dev.setHealth", actor: 1, target: 3, hp: 1 }).ok).toBe(true);
  const events = [];
  for (let turn = 0; turn < 20 && remote.state.location.entities[3]; turn += 1) {
    const result = remote.execute({ type: "wait", actor: 1 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      events.push(...result.events);
    }
  }
  expect(events).toContainEqual(
    expect.objectContaining({ type: "actorDied", actor: 3, killer: 2 }),
  );
  expect(events).not.toContainEqual(expect.objectContaining({ type: "xpGained" }));
  expect(remote.execute({ type: "dev.killGroup", actor: 1, scope: "all" }).ok).toBe(true);
  expect(remote.state.location.entities[1]?.progression?.xp).toBe(0);
});

it("credits a periodic effect to the actor who inflicted it", () => {
  const poisonContent: ContentRegistry = {
    ...content,
    creatures: {
      ...content.creatures,
      "creature.player": {
        ...player,
        naturalWeapon: {
          ...player.naturalWeapon,
          onHit: { effectId: "effect.poison", chance: 100 },
        },
      },
    },
    effects: {
      "effect.poison": {
        nameKey: "poison",
        kind: "debuff",
        duration: 200,
        stacking: { kind: "refresh" },
        periodic: { interval: 100, damage: 15 },
      },
    },
  };
  const run = () => {
    const game = encounter(["@H."], { content: poisonContent });
    const result = game.execute({ type: "attack", actor: 1, target: 2 });
    expect(result).toMatchObject({
      ok: true,
      events: expect.arrayContaining([
        expect.objectContaining({ type: "actorDied", at: 100, actor: 2, killer: 1 }),
        expect.objectContaining({ type: "xpGained", at: 100, actor: 1, amount: 10 }),
      ]),
    });
    return { result, hash: stateHash(game.state) };
  };
  expect(run()).toEqual(run());
});

it("rewards a configured first visit once", () => {
  const withExploration = { ...content, progression: { ...rules, discoveryXp: { test: 10 } } };
  const state = createState(withExploration, "discovery", encounterStart(["@."]));
  const event = { type: "locationEntered", actor: 1, at: 0, location: "test" } as const;
  const context = { content: withExploration, isVisible: () => true };
  expect(runReactors(state, event, context).map(({ type }) => type)).toEqual([
    "xpGained",
    "levelUp",
  ]);
  expect(runReactors(state, event, context)).toEqual([]);
  expect(state.location.entities[1]?.progression).toMatchObject({ xp: 10, visited: ["test"] });
});
