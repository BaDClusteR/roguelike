import { expect, it } from "vitest";
import { cellIndex } from "../core/grid";
import type { Point } from "../core/geometry";
import { chebyshevDistance } from "../core/geometry";
import { createGame, loadGame } from "../game";
import { itemsOnFloor } from "../rules/items";
import { BLOOD_CELL_CAPACITY, bloodFacing } from "../state/blood";
import type { ContentRegistry } from "../templates";
import { rangedContent } from "../testing/ranged";
import { asciiStart } from "../testing/scenario";
import { scorchBlood } from "./blood";

const red = { color: "blood.red", volume: 20 } as const;
const content = {
  ...rangedContent,
  tiles: [
    { id: "tile.floor", passable: true, transparent: true, stainSurface: "floor" },
    { id: "tile.wall", passable: false, transparent: false, stainSurface: "wall" },
  ],
  creatures: {
    "creature.player": {
      ...rangedContent.creatures["creature.player"],
      speed: 200,
      blood: red,
      naturalWeapon: { dice: [6, 1], hitBonus: 100, verbKey: "verb.stab", drawsBlood: true },
    },
    "creature.normal": { ...rangedContent.creatures["creature.normal"], blood: red },
    "creature.slow": {
      id: "creature.slow",
      speed: 90,
      maxHp: 7,
      blood: { color: "blood.green", volume: 2 },
    },
    "creature.fast": { id: "creature.fast", speed: 100, maxHp: 20 },
  },
  items: {
    ...rangedContent.items,
    "item.shell": { ...rangedContent.items["item.shell"], bloodSpread: 3 },
    "item.gun": {
      ...rangedContent.items["item.gun"],
      weapon: {
        ...rangedContent.items["item.gun"].weapon,
        ammo: "item.shell",
        hitBonus: 100,
        dice: [9, 1],
      },
    },
  },
} as const satisfies ContentRegistry;

function setup(map: readonly string[], equipped = false, loot = false) {
  const start = asciiStart(map);
  if (equipped) {
    const hero = start.location.entities[1]!;
    hero.inventory = { items: [{ id: 20, templateId: "item.gun", count: 1, loaded: 1 }] };
    hero.equipment = { hand: 20 };
  }
  if (loot) {
    start.location.entities[2]!.inventory = {
      items: [{ id: 21, templateId: "item.shell", count: 2 }],
    };
  }
  const game = createGame({ content, start, seed: "blood", allowDevCommands: true });
  const stain = (point: Point, eye?: Point) =>
    bloodFacing(
      game.state.location.blood?.[cellIndex(point, game.state.location.width)],
      point,
      eye,
    );
  return { game, stain };
}

it("sends piercing blood down the line of the hit and drips while a victim stands still", () => {
  const { game, stain } = setup([".....", ".@N#.", "....."]);
  expect(game.execute({ type: "attack", actor: 1, target: 2 })).toMatchObject({
    ok: true,
    events: expect.arrayContaining([expect.objectContaining({ type: "damageTaken", amount: 7 })]),
  });
  expect(Object.keys(game.state.location.blood ?? {})).toEqual(["8"]);
  expect(stain({ x: 3, y: 1 }, { x: 2, y: 1 })).toEqual({ color: "blood.red", amount: 4 });
  expect(stain({ x: 3, y: 1 }, { x: 4, y: 1 })).toBeUndefined();
  expect(game.state.location.entities[2]?.bleeding).toEqual({ nextAt: 100, until: 800 });
  expect(game.execute({ type: "dev.advanceTime", actor: 1, ticks: 800 }).ok).toBe(true);
  expect(stain({ x: 2, y: 1 })?.amount).toBe(BLOOD_CELL_CAPACITY);
  expect(game.state.location.entities[2]?.bleeding).toBeUndefined();
  expect(Object.values(game.state.location.blood ?? {})).toHaveLength(3);
});

it("spreads buckshot across adjacent lanes and never stains the map from a robot hit", () => {
  const target = { x: 2, y: 1 };
  const fire = { type: "fire", actor: 1, target } as const;
  const animal = setup([".....", ".@N..", "....."], true);
  expect(animal.game.execute(fire)).toMatchObject({
    ok: true,
    events: expect.arrayContaining([expect.objectContaining({ type: "damageTaken", amount: 9 })]),
  });
  expect([0, 1, 2].map((y) => animal.stain({ x: 3, y })?.amount)).toEqual([1, 2, 2]);
  const robot = setup([".....", ".@F..", "....."], true);
  expect(robot.game.execute(fire)).toMatchObject({
    ok: true,
    events: expect.arrayContaining([expect.objectContaining({ type: "damageTaken", amount: 9 })]),
  });
  expect(robot.game.state.location.blood).toBeUndefined();
  expect(robot.game.state.location.entities[2]?.bleeding).toBeUndefined();
});

it("leaves a trace on every move at critical health even without an active wound", () => {
  const { game, stain } = setup(["@..."]);
  expect(game.execute({ type: "dev.setHealth", actor: 1, target: 1, hp: 25 }).ok).toBe(true);
  for (let x = 0; x < 3; x += 1) {
    expect(game.execute({ type: "move", actor: 1, direction: "east" }).ok).toBe(true);
    expect(stain({ x, y: 0 })).toEqual({ color: "blood.red", amount: 1 });
  }
  expect(stain({ x: 3, y: 0 })).toBeUndefined();
});

it("keeps non-blocking bodies, drops loot and leaks an amount based on the creature", () => {
  const { game, stain } = setup(["............", "@.N...S...F.", "............"], false, true);
  expect(game.execute({ type: "dev.killGroup", actor: 1, scope: "all" }).ok).toBe(true);
  const position = { x: 2, y: 1 };
  expect(game.actorAt(position)).toBeUndefined();
  expect(itemsOnFloor(game.state.location, position)).toEqual([]);
  const drop = game.state.location.entities[21]?.position;
  expect(drop).toBeDefined();
  expect(chebyshevDistance(position, drop!)).toBe(1);
  expect(itemsOnFloor(game.state.location, drop!)).toMatchObject([
    { templateId: "item.shell", count: 2 },
  ]);
  expect(game.state.location.corpses?.[2]).toMatchObject({
    position,
    templateId: "creature.normal",
    leak: { remaining: 20, nextAt: 100 },
  });
  expect(game.state.location.corpses?.[4]?.leak).toBeUndefined();
  expect(game.state.location.blood).toBeUndefined();
  expect(game.execute({ type: "dev.advanceTime", actor: 1, ticks: 700 }).ok).toBe(true);
  const stains = Object.values(game.state.location.blood ?? {});
  expect(stain(position)?.amount).toBe(BLOOD_CELL_CAPACITY);
  expect(stain({ x: 6, y: 1 })).toEqual({ color: "blood.green", amount: 2 });
  expect(stains.reduce((total, stain) => total + ("amount" in stain ? stain.amount : 0), 0)).toBe(
    22,
  );
  expect(Object.values(game.state.location.corpses ?? {}).every(({ leak }) => !leak)).toBe(true);
});

it("lets fresh blood cover a scorched stain while retaining soot underneath", () => {
  const snapshot = setup([".....", ".@N#.", "....."]).game.snapshot();
  const map = snapshot.locations[0]!;
  const wall = { x: 3, y: 1 };
  const west = { x: 2, y: 1 };
  const east = { x: 4, y: 1 };
  const cell = cellIndex(wall, map.width);
  map.soot = { [cell]: true };
  map.blood = { [cell]: { faces: { west: { color: "blood.red", amount: 2, scorched: true } } } };
  const game = loadGame(snapshot, content);
  expect(game.execute({ type: "attack", actor: 1, target: 2 }).ok).toBe(true);
  expect(game.state.location.soot?.[cell]).toBe(true);
  const stain = game.state.location.blood?.[cell];
  expect(bloodFacing(stain, wall, west)).toEqual({ color: "blood.red", amount: 4 });
  expect(bloodFacing(stain, wall, east)).toBeUndefined();
});

it("scorches blood only on the face reached by the blast of an intact wall", () => {
  const { location } = asciiStart(["@.#.."]);
  const west = { color: "blood.red", amount: 4 } as const;
  const east = { color: "blood.green", amount: 5 } as const;
  location.blood = { 2: { faces: { west: { ...west }, east: { ...east } } } };
  scorchBlood(location, content, { x: 2, y: 0 }, { x: 4, y: 0 });
  expect(location.blood[2]).toEqual({
    faces: { west, east: { ...east, amount: 3, scorched: true } },
  });
});

it("shows a corridor wall stain from far along the corridor, and never from behind the wall", () => {
  // A wall at (0, 5) with blood on its east face, which looks into a corridor running north.
  const wall = { x: 0, y: 5 };
  const stain = { faces: { east: { color: "blood.red", amount: 4 } } } as const;
  for (const eye of [
    { x: 1, y: 5 },
    { x: 1, y: 2 },
    { x: 1, y: 9 },
    { x: 3, y: 0 },
  ]) {
    expect(bloodFacing(stain, wall, eye)?.amount).toBe(4);
  }
  // Behind the wall the east face is never seen, however far the hero walks along it.
  for (const eye of [
    { x: -1, y: 5 },
    { x: -1, y: 1 },
    { x: -1, y: 9 },
  ]) {
    expect(bloodFacing(stain, wall, eye)).toBeUndefined();
  }
});
