import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { radioTexts } from "../content/radio/ru";
import { parseReplay, recordGame } from "../dev/replay";
import type { Command } from "../sim/commands/command";
import type { Point } from "../sim/core/geometry";
import { loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { radioPosition, radioReception, radioSignal } from "../sim/rules/radio";
import type { RadioBandId } from "../sim/rules/radio";
import { decodeSave, encodeSave } from "../sim/save/codec";
import saved50 from "../sim/save/examples/v50.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { createDepotGame } from "./new-game";

const actor = 1;

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function start(seed = "air") {
  const game = createDepotGame(seed, { allowDevCommands: true });
  run(game, { type: "dev.give", actor, templateId: "item.radio", count: 1 });
  const item = game.state.location.entities[actor]!.inventory!.items.at(-1)!.id;
  const tune = (band: RadioBandId, step: number) =>
    game.execute({ type: "tuneRadio", actor, item, band, step });
  return { game, item, tune };
}

const station = (name: string) => content.radio.stations.find(({ id }) => id === `radio.${name}`)!;

it("has words for every station and keeps the stations apart on their scales", () => {
  const { bands, stations } = content.radio;
  for (const { nameKey, textKey, thoughtKey, noteKey, band, at, width } of stations) {
    for (const key of [nameKey, textKey, thoughtKey, noteKey]) {
      expect(Object.hasOwn(radioTexts, key), key).toBe(true);
    }
    const scale = bands.find(({ id }) => id === band)!;
    expect(at - width).toBeGreaterThanOrEqual(0);
    expect(at + width).toBeLessThanOrEqual(scale.steps);
    expect(
      stations.filter((other) => other.band === band && Math.abs(other.at - at) < width),
    ).toHaveLength(1);
  }
});

it("hears long waves everywhere, a convoy only near it, and far music only on the way there", () => {
  const { game, tune } = start();
  const { rules, sites } = {
    rules: content.radio,
    sites: game.state.core.world!.sites!,
  };
  const depot = sites["site.depot"]!.position;
  expect(radioPosition(game.state.core, game.state.location)).toEqual({ at: depot, depth: 0 });
  const signalAt = (name: string, position: Point) => {
    const { core, location } = game.state;
    const overworld = core.world!.overworld!;
    const hero = location.entities[actor]!;
    return radioSignal(
      {
        core,
        location: { ...location, id: overworld, entities: { [actor]: { ...hero, position } } },
      },
      rules,
      station(name),
    );
  };
  const corner = { x: 41, y: 23 };
  expect(signalAt("weather", corner)).toBe(1);
  expect(signalAt("numbers", corner)).toBe(1);
  expect(signalAt("convoy", depot)).toBe(1);
  expect(signalAt("convoy", { x: depot.x + 4, y: depot.y })).toBeLessThan(0.6);
  expect(signalAt("convoy", corner)).toBe(0);
  expect(signalAt("concert", { x: 5, y: 20 })).toBe(0);
  expect(signalAt("concert", { x: 30, y: 10 })).toBe(1);

  run(game, { type: "dev.setTime", actor, minute: 9 * 60 });
  // Next to a station only a part of the words comes through, and nothing is written down.
  const near = station("convoy").at + 3;
  expect(radioReception(game.state, content, "ultra", near)).toMatchObject({
    station: { id: "radio.convoy" },
    clarity: 0.5,
  });
  // The convoy sleeps at night: the same place of the scale is silent then.
  run(game, { type: "dev.setTime", actor, minute: 2 * 60 });
  expect(radioReception(game.state, content, "ultra", near)).toBeUndefined();
  run(game, { type: "dev.setTime", actor, minute: 9 * 60 });
  expect(tune("ultra", near)).toEqual({ ok: true, events: [] });
  expect(tune("ultra", station("convoy").at)).toMatchObject({
    ok: true,
    events: [{ type: "stationHeard", station: "radio.convoy" }],
  });
  expect(tune("ultra", station("convoy").at)).toEqual({ ok: true, events: [] });
  // Caught from the side first: the journal knows of it before the name is heard.
  expect(game.state.core.radio).toEqual({
    band: "ultra",
    step: 106,
    heard: ["radio.convoy"],
    caught: ["radio.convoy"],
  });
});

it("loses ultra short waves under the ground at once, short ones nearly, and long ones by depth", () => {
  const { game, tune } = start();
  const left: number[][] = [];
  for (const level of [1, 2, 3, 4]) {
    run(game, { type: "dev.goto", actor, location: `location.research.${level}` });
    expect(radioPosition(game.state.core, game.state.location).depth).toBe(level);
    left.push(
      ["weather", "numbers", "convoy"].map((name) =>
        radioSignal(game.state, content.radio, station(name)),
      ),
    );
  }
  expect(left).toEqual([
    [0.7, 0.14, 0],
    [0.45, 0, 0],
    [0.2, 0, 0],
    [0, 0, 0],
  ]);
  // Not a single station is clear enough below to be recognized.
  run(game, { type: "dev.goto", actor, location: "location.research.1" });
  expect(tune("long", station("weather").at)).toEqual({ ok: true, events: [] });
});

it("takes no time, needs the thing itself and refuses places outside of the scale", () => {
  const { game, item, tune } = start();
  const { time } = game.state.core;
  expect(tune("long", -1).ok).toBe(false);
  expect(tune("long", 129).ok).toBe(false);
  expect(tune("long", 1.5).ok).toBe(false);
  const knife = game.state.location.entities[actor]!.inventory!.items.find(
    (entry) => entry.id !== item,
  );
  expect(
    game.execute({ type: "tuneRadio", actor, item: knife?.id ?? 999, band: "long", step: 1 }).ok,
  ).toBe(false);
  expect(game.state.core.radio).toBeUndefined();
  expect(tune("long", 128).ok).toBe(true);
  expect(game.state.core.time).toBe(time);
});

it("replays the turning of the knob and the first start of a tester", () => {
  const factory = () => createDepotGame("air", { allowDevCommands: true });
  const recording = recordGame(factory());
  const { game } = recording;
  for (const templateId of ["item.radio", "item.badgeCopier"] as const) {
    run(game, { type: "dev.give", actor, templateId, count: 1 });
  }
  const { items } = game.state.location.entities[actor]!.inventory!;
  const [radio, tester] = ["item.radio", "item.badgeCopier"].map(
    (id) => items.find(({ templateId }) => templateId === id)!.id,
  );
  run(game, { type: "tuneRadio", actor, item: radio!, band: "short", step: 44 });
  run(game, { type: "startTester", actor, item: tester! });
  expect(game.execute({ type: "startTester", actor, item: radio! }).ok).toBe(false);
  expect(game.state.core.flags).toMatchObject({ "tester.started": true });
  const replay = parseReplay(JSON.stringify(recording.replay()))!;
  expect(replayScenario(factory, replay).hash).toEqual(stateHash(game.state));
});

it("keeps the place of the pointer and the stations in a save", () => {
  const saved = decodeSave(saved50, content);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { name, snapshot } = saved.value;
  expect(snapshot.core.radio).toEqual({ band: "short", step: 44, heard: ["radio.numbers"] });
  expect(decodeSave(encodeSave(name, loadGame(snapshot, content).snapshot()), content)).toEqual(
    saved,
  );
  for (const broken of [
    saved50.replace('"band": "short"', '"band": "middle"'),
    saved50.replace('"step": 44', '"step": -4'),
    saved50.replace('"radio.numbers"', '"radio.numbers", "radio.numbers"'),
  ]) {
    expect(broken).not.toBe(saved50);
    expect(decodeSave(broken, content).ok).toBe(false);
  }
});
