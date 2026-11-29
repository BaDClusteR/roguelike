import { expect, it, vi } from "vitest";
import type { DevCommand } from "./command";
import { encounter } from "../testing/encounter";

const execute = (game: ReturnType<typeof encounter>, command: DevCommand) => game.execute(command);

it("rejects all dev commands by default and preserves state", () => {
  const game = encounter(["@..."]);
  const before = structuredClone(game.state);
  expect(execute(game, { type: "dev.teleport", actor: 1, to: { x: 2, y: 0 } })).toEqual({
    ok: false,
    reason: "command.devDisabled",
  });
  expect(game.state).toEqual(before);
});

it("teleports only into free cells, updates sight and leaves the clock alone", () => {
  const game = encounter(["@#.....H..............."], { allowDevCommands: true });
  const before = structuredClone(game.state);
  expect(execute(game, { type: "dev.teleport", actor: 1, to: { x: 1, y: 0 } })).toEqual({
    ok: false,
    reason: "command.blockedTile",
  });
  expect(execute(game, { type: "dev.teleport", actor: 1, to: { x: 7, y: 0 } })).toEqual({
    ok: false,
    reason: "command.occupied",
  });
  expect(game.state).toEqual(before);
  expect(execute(game, { type: "dev.teleport", actor: 1, to: { x: 20, y: 0 } }).ok).toBe(true);
  expect(game.actorAt({ x: 20, y: 0 })).toBe(1);
  expect(game.actorAt({ x: 0, y: 0 })).toBeUndefined();
  expect(game.isVisible({ x: 22, y: 0 })).toBe(true);
  expect(game.state.core.time).toBe(0);
});

it("spawns a positioned NPC in the current queue, then advances the world and removes its slot", () => {
  const game = encounter(["@......."], { allowDevCommands: true });
  const at = { x: 4, y: 0 };
  expect(
    execute(game, { type: "dev.spawn", actor: 1, templateId: "creature.nonexistent", at }),
  ).toEqual({ ok: false, reason: "command.unknownTemplate" });
  expect(game.state.core.nextId).toBe(2);
  expect(execute(game, { type: "dev.spawn", actor: 1, templateId: "creature.hunter", at })).toEqual(
    { ok: true, events: [{ type: "actorSpawned", actor: 2, at: 0, position: at }] },
  );
  expect(game.state.location.entities[2]?.health?.hp).toBe(10);
  expect(game.actorAt(at)).toBe(2);
  const advanced = execute(game, { type: "dev.advanceTime", actor: 1, ticks: 150 });
  expect(advanced.ok && advanced.events.map(({ actor, at }) => [actor, at])).toEqual([
    [2, 0],
    [2, 100],
  ]);
  expect(game.state.core.time).toBe(150);
  expect(game.state.location.entities[2]?.position).toEqual({ x: 2, y: 0 });
  expect(execute(game, { type: "dev.setHealth", actor: 1, target: 2, hp: 0 }).ok).toBe(true);
  expect(game.actorAt({ x: 2, y: 0 })).toBeUndefined();
  expect(game.state.location.entities[2]).toBeUndefined();
});

it("protects HP while still rolling combat and can restore a hurt actor", () => {
  const trace = vi.fn();
  const game = encounter(["@H"], { allowDevCommands: true, debug: { trace, report: () => {} } });
  expect(execute(game, { type: "dev.setHealth", actor: 1, target: 1, hp: 4 }).ok).toBe(true);
  expect(execute(game, { type: "dev.setInvulnerable", actor: 1, enabled: true }).ok).toBe(true);
  const result = execute(game, { type: "dev.advanceTime", actor: 1, ticks: 400 });
  expect(
    result.ok && result.events.some((event) => event.type === "damageTaken" && event.amount === 0),
  ).toBe(true);
  expect(game.state.location.entities[1]?.health?.hp).toBe(4);
  expect(trace.mock.calls.some(([channel]) => channel === "combat")).toBe(true);
  expect(trace.mock.calls.some(([channel]) => channel === "ai")).toBe(true);
  expect(execute(game, { type: "dev.setHealth", actor: 1, target: 1, hp: 40 }).ok).toBe(true);
  expect(game.state.location.entities[1]?.health?.hp).toBe(40);
});

it("marks terrain explored without changing current line of sight or time", () => {
  const game = encounter(["@#.H"], { allowDevCommands: true });
  const hidden = { x: 3, y: 0 };
  expect(game.isVisible(hidden)).toBe(false);
  expect(game.state.location.explored[3]).toBe(0);
  expect(execute(game, { type: "dev.reveal", actor: 1 }).ok).toBe(true);
  expect(game.state.location.explored[3]).toBe(1);
  expect(game.isVisible(hidden)).toBe(false);
  expect(game.state.core.time).toBe(0);
});
