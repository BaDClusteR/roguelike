import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { cellIndex } from "../sim/core/grid";
import { createGame } from "../sim/game";
import type { ContentRegistry } from "../sim/templates";
import { asciiStart } from "../sim/testing/scenario";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import type { DungeonPreviewFloor } from "../sim/world/generators/preview";
import { reachableCells } from "../sim/world/generators/sections";
import { isColorId } from "../ui/theme";
import { ruMessages } from "../locale/ru/messages";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";

const content: ContentRegistry = depotContent;
const { fittings: _fittings, ...bare } = content;
const actor = 1;

/** Everything that can be reached on foot if every door is opened. */
function area({ definition, tiles, doors, entities }: DungeonPreviewFloor) {
  const { source, entry } = definition;
  const blocked = new Set(
    Object.values(entities).flatMap(({ position, terminal }) =>
      position && terminal ? [cellIndex(position, source.width)] : [],
    ),
  );
  return reachableCells(
    source,
    entry,
    (cell) => !blocked.has(cell) && (!!doors[cell] || !!content.tiles[tiles[cell]!]?.passable),
  );
}

it("names and paints every fitting, and the plans use only known letters", () => {
  const text = createTranslator("ru", ruMessages, ruLexicon);
  for (const [letter, id] of Object.entries(content.fittings!)) {
    const tile = content.tiles.find((item) => item.id === id);
    expect(tile, letter).toBeDefined();
    expect(text.has(tile!.nameKey!), id).toBe(true);
    expect(isColorId(tile!.glyph?.fg), id).toBe(true);
    const becomes = tile!.destructible?.becomes;
    expect(!becomes || content.tiles.some((item) => item.id === becomes), id).toBe(true);
  }
  for (const [id, role] of Object.entries(content.roomRoles!)) {
    for (const { plan, between = "" } of role.fittings ?? []) {
      const letters = [...plan.join(""), ...between].filter((letter) => letter !== ".");
      expect(
        letters.filter((letter) => !Object.hasOwn(content.fittings!, letter)),
        id,
      ).toEqual([]);
    }
  }
});

it.each([
  ["lab", "alpha", 1],
  ["lab", "gamma", 3],
  ["ship", "alpha", 1],
  ["sewer", "beta", 1],
] as const)("furnishes %s %s %i without hiding anything or closing a way", (kind, seed, depth) => {
  const floorOf = (registry: ContentRegistry) =>
    prepareDungeonPreviews(registry, generatedDungeons, kind, seed).floor(depth)!;
  const before = floorOf(bare);
  const after = floorOf(content);
  expect(floorOf(content).tiles).toEqual(after.tiles);
  expect(after.entities).toEqual(before.entities);
  expect(after.doors).toEqual(before.doors);
  const { floor, width } = after.definition.source;
  const changed = [...after.tiles.keys()].filter(
    (cell) => after.tiles[cell] !== before.tiles[cell],
  );
  expect(changed.length).toBeGreaterThan(kind === "lab" ? 200 : 5);
  expect(changed.every((cell) => before.tiles[cell] === floor || kind === "sewer")).toBe(true);
  const things = new Set(
    Object.values(after.entities).flatMap(({ position }) =>
      position ? [cellIndex(position, width)] : [],
    ),
  );
  expect(changed.filter((cell) => things.has(cell))).toEqual([]);
  const solid = new Set(changed.filter((cell) => !content.tiles[after.tiles[cell]!]?.passable));
  const reached = area(after);
  expect([...area(before)].filter((cell) => !solid.has(cell) && !reached.has(cell))).toEqual([]);
});

const index = (id: string) => content.tiles.findIndex((tile) => tile.id === id);

function scene(rows: readonly string[], items: Readonly<Record<string, number>> = {}) {
  const start = asciiStart(rows, {
    ".": { tile: 0 },
    "#": { tile: 1 },
    g: { tile: index("tile.glassWall") },
    c: { tile: index("tile.curtain") },
    t: { tile: index("tile.emptyCan") },
    "@": { tile: 0, creature: "creature.courier", player: true },
    m: { tile: 0, creature: "creature.mutant" },
  });
  const hero = start.location.entities[actor]!;
  if (Object.keys(items).length) {
    hero.inventory = {
      items: Object.keys(items).map((id, at) => ({
        id: 50 + at,
        templateId: id as `item.${string}`,
        count: 1,
        ...(items[id] ? { loaded: items[id] } : {}),
      })),
    };
    hero.equipment = { hand: 50 };
  }
  const game = createGame({ start, content, seed: "fittings", allowDevCommands: true });
  game.execute({ type: "dev.fullbright", actor, enabled: true });
  return game;
}

it("lets a bullet through the glass, breaks it loudly, and leaves a way over the shards", () => {
  const game = scene(["#######", "#@.g.m#", "#######"], { "item.pistol": 6 });
  const glass = { x: 3, y: 1 };
  expect(game.isVisible({ x: 5, y: 1 })).toBe(true);
  const target = game.actorAt({ x: 5, y: 1 })!;
  const result = game.execute({ type: "fire", actor, target });
  expect(result.ok).toBe(true);
  const { tiles, width } = game.state.location;
  expect(tiles[cellIndex(glass, width)]).toBe(index("tile.glassShards"));
  const { events } = result as Extract<typeof result, { ok: true }>;
  expect(events).toContainEqual(
    expect.objectContaining({ type: "terrainDestroyed", position: glass, loudness: 22 }),
  );
  expect(events.some(({ type }) => type === "damageTaken" || type === "attackMissed")).toBe(true);
});

it("breaks glass by hand and hears a can underfoot", () => {
  const game = scene(["#####", "#@g.#", "#.t.#", "#####"]);
  expect(game.execute({ type: "attack", actor, target: { x: 2, y: 1 } }).ok).toBe(true);
  expect(game.state.location.tiles[cellIndex({ x: 2, y: 1 }, 5)]).toBe(index("tile.glassShards"));
  expect(game.execute({ type: "move", actor, direction: "southEast" }).ok).toBe(true);
  expect(game.lastNoise()?.peak).toBe(12);
});

it("hides what stands behind a curtain, though one can walk through it", () => {
  const game = scene(["#######", "#@.c.m#", "#######"]);
  expect(game.isVisible({ x: 3, y: 1 })).toBe(true);
  expect(game.isVisible({ x: 5, y: 1 })).toBe(false);
  for (let step = 0; step < 2; step += 1) {
    expect(game.execute({ type: "move", actor, direction: "east" }).ok).toBe(true);
  }
  expect(game.isVisible({ x: 5, y: 1 })).toBe(true);
});
