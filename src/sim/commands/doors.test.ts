import { expect, it } from "vitest";
import { createGame } from "../game";
import { lineOfFire } from "../rules/line-of-fire";
import { doorAt, tileAt } from "../rules/terrain";
import type { ContentRegistry } from "../templates";
import { combatContent, encounterStart } from "../testing/encounter";
import { resolveBump } from "./resolve-bump";

function setup(map: string, opensDoors = false, occupied = false) {
  const content: ContentRegistry = {
    ...combatContent,
    tiles: [
      ...combatContent.tiles,
      { id: "tile.closed", passable: false, transparent: false },
      { id: "tile.open", passable: true, transparent: true },
    ],
    brains: {
      ...combatContent.brains,
      "brain.hunter": { behaviors: ["chase", "wander", "idle"], fleeBelow: 0, opensDoors },
    },
  };
  const start = encounterStart([map]);
  const target = { x: map.indexOf("#"), y: 0 };
  start.location.tiles[target.x] = occupied ? 4 : 3;
  start.location.doors = { [target.x]: { closedTile: 3, openTile: 4, open: occupied } };
  if (occupied) {
    start.location.entities[2]!.position = target;
  }
  return { target, content, game: createGame({ content, start, seed: "doors" }) };
}

it("blocks movement, sight and shots until a bump opens the door, then allows re-closing", () => {
  const { game, content, target } = setup("@#..");
  const hero = { x: 0, y: 0 };
  const beyond = { x: 2, y: 0 };
  const fire = () => lineOfFire(content, game.state.location, game.actorAt, hero, beyond).impact;
  expect(game.isVisible(beyond)).toBe(false);
  expect(fire()).toEqual({ kind: "terrain", position: target });
  expect(game.execute({ type: "move", actor: 1, direction: "east" })).toEqual({
    ok: false,
    reason: "command.blockedTile",
  });
  expect(game.state.core.time).toBe(0);
  const bump = resolveBump(game.state, content, game.actorAt, 1, "east");
  expect(bump).toEqual({ type: "openDoor", actor: 1, target });
  expect(game.execute(bump)).toMatchObject({ ok: true, events: [{ type: "doorOpened" }] });
  expect(game.state.location.entities[1]?.position).toEqual(hero);
  expect(game.isVisible(beyond)).toBe(true);
  expect(fire()).toEqual({ kind: "cell", position: beyond });
  expect(game.execute({ type: "closeDoor", actor: 1, target }).ok).toBe(true);
  expect(game.isVisible(beyond)).toBe(false);
  expect(tileAt(content, game.state.location, target)?.passable).toBe(false);
});

it.each([false, true])("respects the AI door permission %s", (opensDoors) => {
  const { game, target } = setup("@.#H", opensDoors);
  const result = game.execute({ type: "wait", actor: 1 });
  expect(result.ok && result.events.some(({ type }) => type === "doorOpened")).toBe(opensDoors);
  expect(doorAt(game.state.location, target)?.open).toBe(opensDoors);
  if (!opensDoors) {
    expect(game.state.location.entities[2]?.position).toEqual({ x: 3, y: 0 });
  }
});

it("rejects closing an occupied door without spending the turn", () => {
  const { game, target } = setup("@#H.", false, true);
  expect(game.actorAt(target)).toBe(2);
  expect(game.execute({ type: "closeDoor", actor: 1, target })).toEqual({
    ok: false,
    reason: "command.occupied",
  });
  expect(doorAt(game.state.location, target)?.open).toBe(true);
  expect(game.state.core.time).toBe(0);
});
