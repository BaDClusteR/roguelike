import { expect, it } from "vitest";
import { createGame } from "../game";
import type { ContentRegistry } from "../templates";
import { combatContent, encounterStart } from "../testing/encounter";
import type { LocationDefinition } from "./world";

it("freezes inactive actors, then expires effects, heals and shifts their turn delay on arrival", () => {
  const start = encounterStart(["@.H.."]);
  const npc = start.location.entities[2]!;
  npc.actor = { nextActAt: 134 };
  npc.health = { hp: 9 };
  npc.effects = [{ effectId: "effect.poison", expiresAt: 600, nextTickAt: 100, stacks: 1 }];
  const content: ContentRegistry = {
    ...combatContent,
    effects: {
      "effect.poison": {
        nameKey: "poison",
        kind: "debuff",
        duration: 600,
        stacking: { kind: "refresh" },
        periodic: { interval: 100, damage: 10 },
      },
    },
  };
  const world: LocationDefinition[] = ["test", "away"].map((id) => ({
    id,
    nameKey: `${id}.name`,
    kind: "settlement",
    entry: { x: 0, y: 0 },
    exits: [],
    source: {
      kind: "map",
      map: { id, width: 5, height: 1, background: 0, areas: [], features: [] },
    },
  }));
  const game = createGame({ start, content, world, allowDevCommands: true, seed: "catch-up" });
  expect(game.execute({ type: "dev.goto", actor: 1, location: "away" }).ok).toBe(true);
  const advance = game.execute({ type: "dev.advanceTime", actor: 1, ticks: 2500 });
  expect(advance).toEqual({ ok: true, events: [] });
  expect(game.locations.get("test")?.entities[2]).toMatchObject({
    actor: { nextActAt: 134 },
    health: { hp: 9 },
    effects: [{ nextTickAt: 100 }],
  });
  expect(game.execute({ type: "dev.goto", actor: 1, location: "test" }).ok).toBe(true);
  expect(game.state.location.entities[2]).toMatchObject({
    actor: { nextActAt: 2634 },
    health: { hp: 10 },
    effects: [],
  });
  const first = game.execute({ type: "wait", actor: 1 });
  expect(first.ok && first.events.some(({ actor }) => actor === 2)).toBe(false);
  const second = game.execute({ type: "wait", actor: 1 });
  expect(second.ok && second.events.some(({ actor, at }) => actor === 2 && at === 2634)).toBe(true);
});
