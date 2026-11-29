import { expect, it } from "vitest";
import { createRngState, Rng } from "../core/rng";
import { combatContent } from "../testing/encounter";
import { effectiveStats, hitChance, resolveMelee } from "./combat";

const stats = { strength: 6, dexterity: 5, intelligence: 5, armor: 1 };

it("clamps hit chances and uses template stats with entity overrides", () => {
  expect(hitChance({ ...stats, dexterity: 0 }, { ...stats, dexterity: 100 })).toBe(5);
  expect(hitChance({ ...stats, dexterity: 100 }, stats)).toBe(95);
  expect(hitChance({ ...stats, dexterity: 3 }, stats)).toBe(60);
  expect(
    effectiveStats(combatContent, { templateId: "creature.player", stats: { armor: 3 } }),
  ).toEqual({ strength: 5, dexterity: 5, intelligence: 5, armor: 3 });
});

it("reproduces the hit and damage sequence for a fixed seed", () => {
  const rng = new Rng(createRngState("Курьер"));
  const weapon = { dice: [1, 6], verbKey: "verb.hit" } as const;
  expect(Array.from({ length: 4 }, () => resolveMelee(stats, stats, weapon, rng))).toEqual([
    undefined,
    2,
    7,
    5,
  ]);
  expect(
    resolveMelee(
      { ...stats, dexterity: 99 },
      { ...stats, armor: 100 },
      weapon,
      new Rng([1, 2, 3, 4]),
    ),
  ).toBe(0);
});
