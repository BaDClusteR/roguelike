import { expect, it } from "vitest";
import { createRngState, Rng } from "../core/rng";
import { combatContent } from "../testing/encounter";
import { attackProfile, effectiveStats, hitChance, rollAttack } from "./combat";

const stats = { strength: 6, dexterity: 5, intelligence: 5, armor: 1 };

it("clamps hit chances and uses template stats with entity overrides", () => {
  expect(hitChance({ ...stats, dexterity: 0 }, { ...stats, dexterity: 100 })).toBe(5);
  expect(hitChance({ ...stats, dexterity: 100 }, stats)).toBe(95);
  expect(hitChance({ ...stats, dexterity: 3 }, stats)).toBe(72);
  expect(
    effectiveStats(combatContent, { templateId: "creature.player", stats: { armor: 3 } }),
  ).toMatchObject({ strength: 5, dexterity: 5, intelligence: 5, armor: 3 });
});

it("matches all outcome bands on 20,000 deterministic rolls", () => {
  const weapon = { dice: [1, 6], verbKey: "verb.hit", critical: 8 } as const;
  const profile = attackProfile(combatContent, { stats }, { stats }, weapon);
  expect(profile).toMatchObject({ clean: 80, graze: 15, miss: 5, critical: 8 });
  const run = () => {
    const rng = new Rng(createRngState("Курьер"));
    const counts = { critical: 0, clean: 0, graze: 0, miss: 0 };
    for (let i = 0; i < 20_000; i += 1) {
      const result = rollAttack(profile, weapon, rng);
      counts[result.quality] += 1;
      if (result.quality === "critical") {
        expect(result.damage).toBe(7);
      }
      if (result.quality === "graze") {
        expect(result.damage).toBeLessThanOrEqual(4);
      }
    }
    return counts;
  };
  const counts = run();
  expect(counts).toEqual(run());
  expect(Math.abs((counts.clean + counts.critical) / 200 - profile.clean)).toBeLessThan(1);
  expect(Math.abs(counts.graze / 200 - profile.graze)).toBeLessThan(1);
  expect(Math.abs(counts.miss / 200 - profile.miss)).toBeLessThan(1);
  expect(Math.abs(counts.critical / 200 - profile.critical)).toBeLessThan(1);
});
