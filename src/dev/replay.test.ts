import { expect, it } from "vitest";
import type { Command } from "../sim/commands/command";
import { encounter } from "../sim/testing/encounter";
import { createGame } from "../sim/game";
import type { ContentRegistry } from "../sim/templates";
import { replayScenario } from "../sim/testing/replay";
import { rangedScenario } from "../sim/testing/ranged";
import { effectsScenario } from "../sim/testing/effects";
import { asciiStart, stateHash, testContent } from "../sim/testing/scenario";
import { parseReplay, recordGame } from "./replay";

it("records actual combat and dev commands and reproduces the state hash after JSON export", () => {
  const factory = (seed: string) => encounter(["@H......#"], { seed, allowDevCommands: true });
  const recording = recordGame(factory("console-replay"));
  const { game } = recording;
  const commands: Command[] = [
    { type: "dev.setInvulnerable", actor: 1, enabled: true },
    { type: "attack", actor: 1, target: 2 },
    { type: "dev.spawn", actor: 1, templateId: "creature.fleeing", at: { x: 6, y: 0 } },
    { type: "dev.reveal", actor: 1 },
    { type: "dev.advanceTime", actor: 1, ticks: 200 },
    { type: "dev.setHealth", actor: 1, target: 2, hp: 0 },
    { type: "dev.killGroup", actor: 1, scope: "all" },
    { type: "dev.teleport", actor: 1, to: { x: 2, y: 0 } },
    { type: "move", actor: 1, direction: "east" },
  ];
  expect(game.execute({ type: "dev.teleport", actor: 1, to: { x: 8, y: 0 } }).ok).toBe(false);
  const results = commands.map((command) => game.execute(command));
  expect(results.every((result) => result.ok)).toBe(true);
  expect(
    results.some(
      (result) => result.ok && result.events.some((event) => event.type === "damageTaken"),
    ),
  ).toBe(true);
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay?.commands).toEqual(commands);
  if (!replay) {
    throw new Error("Failed to parse a recorded replay.");
  }
  expect(replayScenario(factory, replay)).toEqual({
    hash: stateHash(game.state),
    state: game.state,
  });
});

it.each([
  "not json",
  '{"version":0,"seed":"old","commands":[]}',
  '{"version":1,"seed":"ok","commands":[{"type":"move","actor":1,"direction":"up"}]}',
  '{"version":1,"seed":"ok","commands":[{"type":"dev.spawn","actor":1,"templateId":"rat","at":{"x":3,"y":4}}]}',
  '{"version":1,"seed":"ok","commands":[{"type":"dev.advanceTime","actor":1,"ticks":0}]}',
  '{"version":1,"seed":"ok","commands":[{"type":"dev.killGroup","actor":1,"scope":"player"}]}',
  '{"version":1,"seed":"ok","commands":[{"type":"drop","actor":1,"item":2,"count":0}]}',
  '{"version":1,"seed":"ok","commands":[{"type":"equip","actor":1,"item":2,"slot":"feet"}]}',
  '{"version":1,"seed":"ok","commands":[{"type":"dev.give","actor":1,"templateId":"creature.cat","count":1}]}',
  '{"version":1,"seed":"ok","commands":[{"type":"fire","actor":1,"target":{"x":1.5,"y":3}}]}',
  '{"version":1,"seed":"ok","commands":[{"type":"fire","actor":1,"target":-1}]}',
])("rejects malformed or unsupported replay %s", (value) => {
  expect(parseReplay(value)).toBeUndefined();
});

it("reproduces shots at entities and cells, reloads, AI and magazine state across replay", () => {
  const factory = (seed: string) =>
    rangedScenario(["@...F..", "......."], {
      seed,
      player: { loaded: 2, reserve: 4 },
      shooter: { loaded: 1, reserve: 2 },
    }).game;
  const recording = recordGame(factory("ranged-replay"));
  const commands: Command[] = [
    { type: "fire", actor: 1, target: 2 },
    { type: "fire", actor: 1, target: { x: 2, y: 1 } },
    { type: "reload", actor: 1 },
    { type: "fire", actor: 1, target: { x: 3, y: 1 } },
    { type: "unload", actor: 1 },
    { type: "reload", actor: 1 },
    { type: "unload", actor: 1, item: 20 },
  ];
  const results = commands.map((command) => recording.game.execute(command));
  expect(results.every(({ ok }) => ok)).toBe(true);
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay?.commands).toEqual(commands);
  expect(replayScenario(factory, replay!).hash).toBe(stateHash(recording.game.state));
  const duplicate = factory("ranged-replay");
  expect(commands.map((command) => duplicate.execute(command))).toEqual(results);
});

it("replays timed effects, consumables, Psi and their developer commands", () => {
  const factory = (seed: string) => effectsScenario(["@.N...."], seed).game;
  const recording = recordGame(factory("psi-replay"));
  const commands: Command[] = [
    { type: "dev.setPsi", actor: 1, points: 18 },
    { type: "dev.effect", actor: 1, effectId: "effect.poison", duration: 300 },
    { type: "dev.give", actor: 1, templateId: "item.kit", count: 1 },
    { type: "usePsi", actor: 1, ability: "psi.focus" },
    { type: "usePsi", actor: 1, ability: "psi.cell", target: { x: 2, y: 0 } },
    { type: "usePsi", actor: 1, ability: "psi.push", target: { x: 2, y: 0 } },
    { type: "use", actor: 1, item: 3 },
    { type: "dev.advanceTime", actor: 1, ticks: 400 },
  ];
  const results = commands.map((command) => recording.game.execute(command));
  expect(results.every(({ ok }) => ok)).toBe(true);
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay?.commands).toEqual(commands);
  expect(replayScenario(factory, replay!).hash).toBe(stateHash(recording.game.state));
  const duplicate = factory("psi-replay");
  expect(commands.map((command) => duplicate.execute(command))).toEqual(results);
});

it("round-trips all inventory commands with stable IDs after giving and splitting items", () => {
  const content: ContentRegistry = {
    ...testContent,
    items: {
      "item.ammo": {
        id: "item.ammo",
        nameKey: "ammo",
        descriptionKey: "ammo.description",
        glyph: { ch: "=", fg: "text" },
        kind: "misc",
        stackable: true,
        weight: 20,
      },
      "item.knife": {
        id: "item.knife",
        nameKey: "knife",
        descriptionKey: "knife.description",
        glyph: { ch: "/", fg: "text" },
        kind: "melee",
        stackable: false,
        weight: 200,
        weapon: { dice: [1, 6], verbKey: "verb.hit" },
      },
    },
  };
  const factory = (seed: string) =>
    createGame({
      content,
      seed,
      start: asciiStart(["@."]),
      allowDevCommands: true,
    });
  const recording = recordGame(factory("replay-items"));
  const commands: Command[] = [
    { type: "dev.give", actor: 1, templateId: "item.ammo", count: 30 },
    { type: "dev.give", actor: 1, templateId: "item.knife", count: 1 },
    { type: "equip", actor: 1, item: 3, slot: "hand" },
    { type: "drop", actor: 1, item: 2, count: 4 },
    { type: "pickUp", actor: 1, item: 4 },
    { type: "unequip", actor: 1, slot: "hand" },
    { type: "drop", actor: 1, item: 3 },
  ];
  for (const command of commands) {
    expect(recording.game.execute(command).ok).toBe(true);
  }
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay?.commands).toEqual(commands);
  if (replay) {
    expect(replayScenario(factory, replay).state).toEqual(recording.game.state);
  }
});
