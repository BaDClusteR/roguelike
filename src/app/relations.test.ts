import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { areHostile } from "../sim/rules/relations";

const core = { playerId: 1, factions: {} };
const hero = { id: 1, faction: "faction.courier" as const };
const vera = { id: 5, faction: "faction.settlers" as const, companion: { leaderId: 1 } };
const bandit = { id: 9, faction: "faction.bandits" as const };
const spared = { ...bandit, combat: { parley: { spared: true as const } } };

it("lets a spared bandit leave the whole party alone, not only the courier", () => {
  const entities = { 1: hero, 5: vera, 9: spared };
  expect(areHostile(depotContent, hero, spared, core, entities)).toBe(false);
  expect(areHostile(depotContent, vera, spared, core, entities)).toBe(false);
  expect(areHostile(depotContent, spared, vera, core, entities)).toBe(false);
  // Without mercy the bandit is still an enemy to both.
  expect(areHostile(depotContent, vera, bandit, core, { ...entities, 9: bandit })).toBe(true);
});
