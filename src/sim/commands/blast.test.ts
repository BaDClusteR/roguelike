import { expect, it } from "vitest";
import { chebyshevDistance, distanceSquared } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex, cellPoint } from "../core/grid";
import { createGame, loadGame } from "../game";
import { SMOKE_DURATION } from "../rules/smoke";
import { tileAt } from "../rules/terrain";
import type { ItemTemplateId } from "../state/items";
import type { ContentRegistry } from "../templates";
import { rangedContent } from "../testing/ranged";
import { asciiStart, stateHash, testLegend } from "../testing/scenario";

const content: ContentRegistry = {
  ...rangedContent,
  progression: { thresholds: [0, 10, 25], pointsPerLevel: 2 },
  tiles: [
    { id: "tile.floor", passable: true, transparent: true, stainSurface: "floor" },
    {
      id: "tile.wall",
      passable: false,
      transparent: false,
      stainSurface: "wall",
      destructible: { hp: 12, becomes: "tile.debris" },
    },
    {
      id: "tile.door",
      passable: false,
      transparent: false,
      destructible: { hp: 8, becomes: "tile.debris" },
    },
    { id: "tile.debris", passable: true, transparent: true, stainSurface: "floor" },
  ],
  creatures: {
    ...rangedContent.creatures,
    "creature.normal": {
      ...rangedContent.creatures["creature.normal"],
      xp: 10,
      blood: { color: "blood.red", volume: 20 },
    },
  },
  items: {
    ...rangedContent.items,
    "item.round": {
      ...rangedContent.items["item.round"],
      explosion: { radius: 3, damage: 24, force: 24, edgePercent: 75, terrainDamage: 24 },
    },
  },
};

function setup(
  map: readonly string[],
  items: readonly (Point & { templateId: ItemTemplateId })[] = [],
) {
  const start = asciiStart(map, testLegend);
  const entities = start.location.entities;
  entities[1]!.inventory = { items: [{ id: 20, templateId: "item.gun", count: 1, loaded: 1 }] };
  entities[1]!.equipment = { hand: 20 };
  items.forEach(({ x, y, templateId }, index) => {
    const id = 30 + index;
    entities[id] = { id, position: { x, y }, item: { id, templateId, count: 1 } };
  });
  return createGame({ content, start, seed: "blast", allowDevCommands: true });
}

it("hurts the shooter at the edge, demolishes walls and doors, and respects intact cover for that wave", () => {
  const game = setup(["@..#.+...", "....#....", "...N.N..."]);
  const impact = { x: 3, y: 0 };
  expect(game.isVisible({ x: 5, y: 0 })).toBe(false);
  const result = game.execute({ type: "fire", actor: 1, target: impact });
  expect(result.ok).toBe(true);
  if (!result.ok) {
    return;
  }
  const wave = result.events.find((event) => event.type === "explosion");
  expect(wave).toMatchObject({ center: impact, destroyed: 3 });
  expect(wave?.rings[3]).toContainEqual({ x: 0, y: 0 });
  expect(wave?.rings.flat()).not.toContainEqual({ x: 5, y: 2 });
  const hurt = result.events.filter((event) => event.type === "blastDamage");
  expect(hurt.map(({ subject, amount }) => [subject.id, amount])).toEqual([
    [2, 20],
    [1, 18],
  ]);
  expect(game.state.location.entities[1]?.health?.hp).toBe(82);
  expect(game.state.location.entities[3]?.health?.hp).toBe(40);
  for (const point of [impact, { x: 4, y: 1 }, { x: 5, y: 0 }]) {
    expect(tileAt(content, game.state.location, point)?.id).toBe("tile.debris");
  }
  expect(game.isVisible({ x: 5, y: 0 })).toBe(false);
  expect(game.execute({ type: "dev.advanceTime", actor: 1, ticks: SMOKE_DURATION }).ok).toBe(true);
  expect(game.state.location.smoke).toBeUndefined();
  expect(game.isVisible({ x: 5, y: 0 })).toBe(true);
});

it("chains to floor rockets beyond the first radius, credits kills and sprays blood farther than adjacent cells", () => {
  const run = () => {
    const position = { x: 9, y: 1 };
    const game = setup(
      ["............", "@........N..", "............"],
      [
        { x: 6, y: 1, templateId: "item.round" },
        { ...position, templateId: "item.round" },
        { x: 0, y: 0, templateId: "item.shell" },
      ],
    );
    const result = game.execute({ type: "fire", actor: 1, target: { x: 4, y: 1 } });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    const theBlasts = result.events.filter((event) => event.type === "explosion");
    expect(theBlasts.map(({ center }) => center)).toEqual([
      { x: 4, y: 1 },
      { x: 6, y: 1 },
      position,
    ]);
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: "actorDied", actor: 2, killer: 1 }),
    );
    expect(result.events).toContainEqual(expect.objectContaining({ type: "xpGained", amount: 10 }));
    expect(game.state.location.entities[30]).toBeUndefined();
    expect(game.state.location.entities[31]).toBeUndefined();
    expect(game.state.location.entities[32]?.item?.templateId).toBe("item.shell");
    expect(game.state.location.corpses?.[2]).toBeUndefined();
    const { width, blood, smoke, soot } = game.state.location;
    for (const key of Object.keys(smoke ?? {})) {
      expect(soot?.[Number(key)]).toBe(true);
      if (blood?.[Number(key)]) {
        expect(blood[Number(key)]).toMatchObject({ scorched: true });
      }
    }
    expect(
      Object.keys(blood ?? {}).some(
        (key) => distanceSquared(position, cellPoint(Number(key), width)) > 2,
      ),
    ).toBe(true);
    return { result, hash: stateHash(game.state) };
  };
  expect(run()).toEqual(run());
});

it("soots cells and existing remains, destroys central loot and throws loot at the edge", () => {
  const game = setup(
    ["@.......", "......N.", "........"],
    [
      { x: 4, y: 1, templateId: "item.shell" },
      { x: 5, y: 1, templateId: "item.shell" },
    ],
  );
  expect(game.execute({ type: "dev.setHealth", actor: 1, target: 2, hp: 0 }).ok).toBe(true);
  expect(game.state.location.corpses?.[2]?.charred).toBeUndefined();
  expect(game.execute({ type: "fire", actor: 1, target: { x: 3, y: 1 } }).ok).toBe(true);
  const { width, entities, corpses, soot } = game.state.location;
  expect(entities[30]).toBeUndefined();
  expect(entities[31]?.position).toEqual({ x: 7, y: 1 });
  expect(soot?.[cellIndex({ x: 3, y: 1 }, width)]).toBe(true);
  expect(soot?.[cellIndex({ x: 7, y: 1 }, width)]).toBeUndefined();
  expect(corpses?.[2]).toMatchObject({ charred: true, position: { x: 7, y: 1 } });
});

it("lets a blast-thrown item bounce off a wall before the outer ring reaches it", () => {
  const game = setup(["@.....#."], [{ x: 5, y: 0, templateId: "item.shell" }]);
  expect(game.execute({ type: "fire", actor: 1, target: { x: 3, y: 0 } }).ok).toBe(true);
  expect(game.state.location.entities[30]?.position).toEqual({ x: 4, y: 0 });
  expect(tileAt(content, game.state.location, { x: 6, y: 0 })?.id).toBe("tile.debris");
});

it.each([
  { center: { x: 4, y: 3 }, landing: { x: 8, y: 3 } },
  { center: { x: 6, y: 3 }, landing: undefined },
])("throws inventory outwards when a carrier dies at $center", ({ center, landing }) => {
  const base = setup(
    Array.from({ length: 7 }, (_, y) => (y === 3 ? ".@....N....." : "............")),
  );
  const saved = base.snapshot();
  const carrier = saved.locations[0]!.entities[2]!;
  carrier.health = { hp: 1 };
  carrier.inventory = { items: [{ id: 30, templateId: "item.shell", count: 1 }] };
  saved.core.nextId = 31;
  const game = loadGame(saved, content);
  expect(game.execute({ type: "fire", actor: 1, target: center }).ok).toBe(true);
  const dropped = game.state.location.entities[30]?.position;
  expect(dropped).toBeDefined();
  if (landing) {
    expect(dropped).toEqual(landing);
  } else {
    expect(chebyshevDistance(dropped!, center)).toBeGreaterThanOrEqual(2);
  }
});

it("does not apply the wave twice to loot that lands on a floor stack in a later ring", () => {
  const base = setup(
    ["............", ".@...N......", "............"],
    [{ x: 7, y: 1, templateId: "item.shell" }],
  );
  const saved = base.snapshot();
  const carrier = saved.locations[0]!.entities[2]!;
  carrier.health = { hp: 1 };
  carrier.inventory = { items: [{ id: 31, templateId: "item.shell", count: 1 }] };
  saved.core.nextId = 32;
  const game = loadGame(saved, content);
  expect(game.execute({ type: "fire", actor: 1, target: { x: 4, y: 1 } }).ok).toBe(true);
  expect(game.state.location.entities[31]?.position).toEqual({ x: 7, y: 1 });
  expect(game.state.location.entities[30]?.position).toEqual({ x: 9, y: 1 });
});
