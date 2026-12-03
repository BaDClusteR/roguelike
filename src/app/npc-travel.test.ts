import { expect, it } from "vitest";
import { travelers, witnessAppointment } from "../content/calendar";
import { depotContent } from "../content/depot";
import type { Command } from "../sim/commands/command";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import example from "../sim/save/examples/v15.json?raw";
import { evaluateCondition } from "../sim/script/conditions";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { nextNpcDuty, npcDuty } from "../sim/world/npc-travel";
import { createDepotGame } from "./new-game";

const player = { actor: 1 } as const;
const settlement = "location.settlement";
const wastes = "location.wastes";
const depot = "location.depot";
const { witness, lodger } = travelers;

function create(seed: string) {
  return createDepotGame(seed, { allowDevCommands: true });
}

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function goto(game: Game, location: string) {
  return run(game, { type: "dev.goto", ...player, location });
}

function setTime(game: Game, h: number, m = 0) {
  return run(game, { type: "dev.setTime", ...player, minute: h * 60 + m });
}

function advance(game: Game, seconds: number) {
  return run(game, { type: "dev.advanceTime", ...player, ticks: seconds * TICKS_PER_SECOND });
}

function named(game: Game, tag: string) {
  const { world } = game.state.core;
  const entry = world!.npcs![tag]!;
  const pending = world!.offstage?.[tag]?.entity;
  const matches = game.locations.ids().flatMap((id) =>
    Object.values(game.locations.get(id)!.entities)
      .filter((entity) => entity.tag === tag)
      .map((entity) => ({ entity, location: id })),
  );
  expect(matches.length + Number(!!pending)).toBe(entry.dead ? 0 : 1);
  expect(matches[0]?.location ?? entry.location).toBe(entry.location);
  const entity = matches[0]?.entity ?? pending;
  expect(entity?.id).toBe(entry.dead ? undefined : entry.id);
  return { entry, pending, entity };
}

it("resolves a daily shift through midnight and lets a one-time appointment override home", () => {
  const game = create("duties");
  goto(game, settlement);
  const world = game.state.core.world!;
  const clerk = named(game, witness).entity!;
  expect(npcDuty(depotContent, world, clerk, witnessAppointment.from - 1)).toMatchObject({
    location: settlement,
  });
  expect(npcDuty(depotContent, world, clerk, witnessAppointment.from)).toMatchObject({
    location: wastes,
    place: { zone: "witnessCache" },
    activity: "work",
  });
  expect(npcDuty(depotContent, world, clerk, witnessAppointment.to)).toMatchObject({
    location: settlement,
  });
  expect(nextNpcDuty(depotContent, world, clerk, 0)).toEqual({
    time: witnessAppointment.from,
    location: wastes,
  });
  const resident = named(game, lodger).entity!;
  setTime(game, 0, 1);
  expect(npcDuty(depotContent, world, resident, game.state.core.time)).toMatchObject({
    location: wastes,
    activity: "sleep",
  });
  setTime(game, 5);
  expect(npcDuty(depotContent, world, resident, game.state.core.time)).toMatchObject({
    location: settlement,
    activity: "work",
  });
});

it("walks out through the settlement exit, waits offstage, and keeps identity on the first visit", () => {
  const game = create("follow-witness");
  goto(game, settlement);
  run(game, { type: "dev.teleport", ...player, to: { x: 28, y: 9 } });
  setTime(game, 22, 59);
  const id = named(game, witness).entry.id;
  const events = advance(game, 70);
  expect(
    events.some(
      (event) =>
        event.type === "actorMoved" && event.actor === id && event.to.x === 28 && event.to.y === 10,
    ),
  ).toBe(true);
  expect(events.find((event) => event.type === "actorLeft" && event.actor === id)).toMatchObject({
    location: wastes,
    traveler: { position: { x: 28, y: 10 } },
  });
  expect(game.state.core.log.at(-1)?.key).toBe("log.actorLeft");
  expect(named(game, witness).pending).toMatchObject({ id });
  expect(game.locations.has(wastes)).toBe(false);
  run(game, { type: "move", ...player, direction: "south" });
  run(game, { type: "travel", ...player });
  const where = named(game, witness);
  expect(game.state.location.id).toBe(wastes);
  expect(where.entity?.position).toEqual({ x: 12, y: 13 });
  expect(where.pending).toBeUndefined();
  expect(
    evaluateCondition(
      { type: "npcAt", npc: witness, location: wastes },
      {
        state: game.state,
        content: depotContent,
        subject: undefined,
      },
    ),
  ).toBe(true);
  setTime(game, 2, 1);
  expect(named(game, witness).entry.location).toBe(settlement);
  expect(named(game, witness).entity?.position).toEqual({ x: 27, y: 12 });
});

it("shows a traveler appearing at the entrance on the destination map", () => {
  const game = create("witness-arrival");
  goto(game, settlement);
  goto(game, wastes);
  run(game, { type: "dev.killGroup", ...player, scope: "hostile" });
  setTime(game, 22, 59);
  run(game, { type: "dev.teleport", ...player, to: { x: 5, y: 12 } });
  const id = named(game, witness).entry.id;
  const events = advance(game, 75);
  expect(events.find((event) => event.type === "actorArrived" && event.actor === id)).toMatchObject(
    {
      location: settlement,
      traveler: { position: { x: 4, y: 12 } },
    },
  );
  expect(game.state.core.log.some(({ key }) => key === "log.actorArrived")).toBe(true);
  expect(named(game, witness).entity?.position).toEqual({ x: 12, y: 13 });
});

it("transfers actors during a time jump, round-trips offstage and active state, and replays exactly", () => {
  const game = create("traveler-save");
  const commands = [
    { type: "dev.goto", ...player, location: settlement },
    { type: "dev.goto", ...player, location: depot },
    { type: "dev.setTime", ...player, minute: 23 * 60 + 30 },
  ] as const satisfies readonly Command[];
  const next = { type: "dev.goto", ...player, location: wastes } as const;
  for (const command of commands) {
    run(game, command);
  }
  expect(named(game, witness).pending).toBeDefined();
  expect(named(game, lodger).pending).toBeDefined();
  const save = (value: Game) => {
    const decoded = decodeSave(encodeSave("travel", value.snapshot()), depotContent);
    if (!decoded.ok) {
      throw new Error(decoded.reason);
    }
    return loadGame(decoded.value.snapshot, depotContent, { allowDevCommands: true });
  };
  const restored = save(game);
  expect(stateHash(restored.state)).toBe(stateHash(game.state));
  for (const value of [restored, game]) {
    run(value, next);
    expect(named(value, witness).entity?.position).toEqual({ x: 12, y: 13 });
    expect(named(value, lodger).entity?.position).toEqual({ x: 4, y: 16 });
    expect(named(save(value), lodger).pending).toBeUndefined();
  }
  expect(stateHash(restored.state)).toBe(stateHash(game.state));
  expect(
    replayScenario(create, {
      version: 1,
      seed: "traveler-save",
      commands: [...commands, next],
    }).hash,
  ).toBe(stateHash(game.state));
});

it("keeps a dead traveler absent and lets a temporarily hostile traveler resume after reconciliation", () => {
  const game = create("travel-exceptions");
  goto(game, settlement);
  setTime(game, 21, 59);
  const deceased = named(game, lodger).entry;
  run(game, { type: "dev.setHealth", ...player, target: deceased.id, hp: 0 });
  expect(named(game, lodger).entry.dead).toBe(true);
  setTime(game, 22, 59);
  run(game, { type: "dev.reputation", ...player, faction: "faction.settlers", value: -100 });
  run(game, { type: "dev.setInvulnerable", ...player, enabled: true });
  setTime(game, 23);
  expect(named(game, witness).entry.location).toBe(settlement);
  run(game, { type: "dev.reputation", ...player, faction: "faction.settlers", value: 0 });
  advance(game, 12);
  expect(named(game, witness).entry.location).toBe(wastes);
  goto(game, wastes);
  expect(named(game, lodger).entry.dead).toBe(true);
  expect(goto(game, settlement)).toContainEqual(
    expect.objectContaining({ type: "locationEntered" }),
  );
  expect(named(game, lodger).entity).toBeUndefined();
});

it("postpones departure while the traveler has a live combat target", () => {
  const game = create("travel-after-combat");
  goto(game, settlement);
  setTime(game, 22, 59);
  const intruder = game.state.core.nextId;
  run(game, { type: "dev.spawn", ...player, templateId: "creature.settler", at: { x: 26, y: 12 } });
  const snapshot = game.snapshot();
  const npc = named(game, witness);
  const actor = snapshot.locations.find(({ id }) => id === settlement)!.entities[npc.entry.id]!;
  actor.hostileTo = [intruder];
  actor.brain!.memory = { targetId: intruder, lastSeenAt: { x: 26, y: 12 } };
  const restored = loadGame(snapshot, depotContent, { allowDevCommands: true });
  setTime(restored, 23);
  expect(named(restored, witness).entry.location).toBe(settlement);
  run(restored, { type: "dev.setHealth", ...player, target: intruder, hp: 0 });
  expect(
    advance(restored, 12).some((event) => event.type === "actorLeft" && event.actor === actor.id),
  ).toBe(true);
  expect(named(restored, witness).entry.location).toBe(wastes);
});

it("validates the version fifteen fixture and rejects a duplicate identity or a desynchronized registry", () => {
  const result = decodeSave(example, depotContent);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  expect(result.value.snapshot.core.world?.offstage?.["test.witness"]?.entity.id).toBe(2);
  expect(decodeSave(encodeSave(result.value.name, result.value.snapshot), depotContent)).toEqual(
    result,
  );
  for (const corrupted of [
    example.replace(/"id": 2,\s*"home"/u, '"id": 1, "home"'),
    example.replace(/"entity":\s*\{\s*"id": 2,/u, '"entity": { "id": 1,'),
    example.replace(
      /"location": "test.away",\s*"homePosition"/u,
      '"location": "test.missing", "homePosition"',
    ),
  ]) {
    expect(decodeSave(corrupted, depotContent)).toEqual({ ok: false, reason: "save.invalid" });
  }
});
