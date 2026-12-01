import { expect, it } from "vitest";
import { createGame } from "../game";
import { encounterStart, combatContent } from "../testing/encounter";
import type { LocationDefinition } from "../world/world";

const here = { x: 0, y: 0 };
const actor = { id: 1, templateId: "creature.hunter", position: here } as const;

it.each([1, 3])(
  "tries an occupied arrival on a map of width %s without corrupting the store",
  (width) => {
    const world: LocationDefinition[] = [
      {
        id: "test",
        nameKey: "test.name",
        kind: "settlement",
        entry: here,
        source: {
          kind: "map",
          map: { id: "test", width: 2, height: 1, background: 0, areas: [], features: [] },
        },
        exits: [{ kind: "down", position: here, destination: "target", arrival: here }],
      },
      {
        id: "target",
        nameKey: "target.name",
        kind: "dungeon",
        entry: here,
        source: {
          kind: "map",
          map: {
            id: "target",
            width,
            height: 1,
            background: 0,
            areas: [],
            features: [],
            actors: [actor],
          },
        },
        exits: [{ kind: "up", position: here, destination: "test", arrival: here }],
      },
    ];
    const game = createGame({
      content: combatContent,
      start: encounterStart(["@."]),
      world,
      seed: "occupied",
    });
    const before = structuredClone(game.state);
    const result = game.execute({ type: "travel", actor: 1 });
    if (width === 1) {
      expect(result).toEqual({ ok: false, reason: "command.noArrival" });
      expect(game.state).toEqual(before);
      expect(game.locations.has("target")).toBe(false);
      expect(game.actorAt(here)).toBe(1);
    } else {
      expect(result.ok).toBe(true);
      expect(game.state.location.entities[1]?.position).toEqual({ x: 1, y: 0 });
      expect(game.actorAt({ x: 1, y: 0 })).toBe(1);
      expect(game.locations.get("test")?.entities[1]).toBeUndefined();
    }
  },
);
