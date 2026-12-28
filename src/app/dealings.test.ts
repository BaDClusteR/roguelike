import { expect, it } from "vitest";
import { depot, depotContent } from "../content/depot";
import { recordGame } from "../dev/replay";
import type { Command } from "../sim/commands/command";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { parseDialog } from "../sim/dialog/parse";
import { DEALINGS_LIMIT, isMet, setReputation } from "../sim/rules/reputation";
import { decodeSave, encodeSave } from "../sim/save/codec";
import saved53 from "../sim/save/examples/v53.json?raw";
import saved54 from "../sim/save/examples/v54.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { buildStart } from "../sim/world/build-location";

const actor = 1;
const settlers = "faction.settlers";

function factory(): Game {
  return createGame({
    content: depotContent,
    seed: "dealings",
    allowDevCommands: true,
    start: buildStart({
      ...depot,
      floorItems: [],
      actors: [{ id: 2, position: { x: 13, y: 10 }, templateId: "creature.settler" }],
    }),
  });
}

function run(game: Game, command: Command) {
  const result = game.execute(command);
  expect(result, JSON.stringify(command)).toMatchObject({ ok: true });
}

it("knows nobody at first, meets a group with the first word and remembers a good one", () => {
  const { game, replay } = recordGame(factory());
  expect(isMet(game.state.core, settlers)).toBe(false);
  run(game, { type: "talk", actor, target: 2 });
  expect(game.state.core.dealings).toEqual({ [settlers]: [] });
  run(game, { type: "dialogChoose", actor, node: "hello", choice: "directions" });
  run(game, { type: "dialogChoose", actor, node: "directions", choice: "help" });
  expect(game.state.core.dealings?.[settlers]).toEqual([
    {
      at: expect.any(Number) as number,
      delta: 10,
      reason: { type: "words", textKey: "faction.settlers.asked" },
    },
  ]);
  const name = "dealings";
  const saved = decodeSave(encodeSave(name, game.snapshot()), depotContent);
  expect(saved.ok && loadGame(saved.value.snapshot, depotContent).state).toEqual(game.state);
  expect(replayScenario(factory, replay()).hash).toBe(stateHash(game.state));
});

it("makes an enemy of the whole group with one attack without a reason, however dear it was", () => {
  const game = factory();
  run(game, { type: "dev.reputation", actor, faction: settlers, value: 100 });
  for (let blow = 0; blow < 60 && game.state.location.entities[2]?.actor; blow += 1) {
    game.execute({ type: "attack", actor, target: 2 });
  }
  const dealings = game.state.core.dealings?.[settlers];
  expect(dealings).toMatchObject([
    { delta: -160, reason: { type: "attack", who: "creature.settler" } },
    { delta: -30, reason: { type: "kill", who: "creature.settler" } },
  ]);
  expect(game.state.core.factions?.[settlers]).toBe(-90);
});

it("lets the attitude of bandits sink with their dead, but keeps no record of them", () => {
  const game = createGame({
    content: depotContent,
    seed: "bandits",
    allowDevCommands: true,
    start: buildStart({
      ...depot,
      floorItems: [],
      actors: [{ id: 2, position: { x: 13, y: 10 }, templateId: "creature.bandit" }],
    }),
  });
  run(game, { type: "dev.setInvulnerable", actor, enabled: true });
  for (let blow = 0; blow < 90 && game.state.location.entities[2]?.actor; blow += 1) {
    game.execute({ type: "attack", actor, target: 2 });
  }
  expect(game.state.location.entities[2]?.actor).toBeUndefined();
  expect(game.state.core.factions?.["faction.bandits"]).toBe(-5);
  expect(game.state.core.dealings?.["faction.bandits"] ?? []).toEqual([]);
});

it("forgets the oldest deeds", () => {
  const { core } = structuredClone(factory().state) as Game["state"] & {
    core: Parameters<typeof setReputation>[0];
  };
  for (let deed = 0; deed < DEALINGS_LIMIT + 3; deed += 1) {
    setReputation(core, settlers, deed + 1, { type: "words", textKey: `test.deed${deed}` });
  }
  expect(core.dealings?.[settlers]).toHaveLength(DEALINGS_LIMIT);
  expect(core.dealings?.[settlers]?.[0]?.reason).toEqual({
    type: "words",
    textKey: "test.deed3",
  });
});

it("reads a reason next to a change of the attitude", () => {
  const parsed = parseDialog(
    "dialog.test",
    ":hello\nreputation: settlers +5 parcel свёрток дошёл\nreputation: bandits -5\nДа.",
    "test.dlg",
  );
  expect(parsed.texts).toMatchObject({ "faction.settlers.parcel": "свёрток дошёл" });
  expect(JSON.stringify(parsed)).toContain('"reasonKey":"faction.settlers.parcel"');
  for (const wrong of ["settlers", "settlers +5 parcel", "settlers много"]) {
    expect(() => parseDialog("dialog.test", `:hello\nreputation: ${wrong}`, "test.dlg")).toThrow();
  }
});

it("loads a save without the memory of deeds, and rejects a broken one", () => {
  const old = decodeSave(saved53, depotContent);
  expect(old.ok && old.value.snapshot.core.dealings).toBeUndefined();
  const saved = decodeSave(saved54, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  expect(saved.value.snapshot.core.dealings?.[settlers]?.map(({ delta }) => delta)).toEqual([10]);
  expect(decodeSave(encodeSave(saved.value.name, saved.value.snapshot), depotContent)).toEqual(
    saved,
  );
  for (const [from, to] of [
    ['"type": "words"', '"type": "rumour"'],
    ['"delta": 10', '"delta": "10"'],
    ['"dealings": {', '"dealings": { "faction.nobody": [],'],
  ] as const) {
    expect(saved54).toContain(from);
    expect(decodeSave(saved54.replace(from, to), depotContent).ok).toBe(false);
  }
});
