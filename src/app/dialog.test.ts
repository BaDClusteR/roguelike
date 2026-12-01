import dialogFixture from "../sim/save/examples/v6.json?raw";
import { expect, it } from "vitest";
import { depot, depotContent } from "../content/depot";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { resolveBump } from "../sim/commands/resolve-bump";
import { neighbors } from "../sim/core/grid";
import { ACTION_COST } from "../sim/core/time";
import { validateDialogs } from "../sim/dialog/validate";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { tileAt } from "../sim/rules/terrain";
import { areHostile } from "../sim/rules/relations";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { buildStart } from "../sim/world/build-location";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createMemorySaveStorage } from "./memory-save-storage";
import { SaveService } from "./save-service";

const player = { actor: 1 } as const;
const text = createTranslator("ru", ruMessages, ruLexicon);

function factory(seed = "dialog") {
  return createGame({
    content: depotContent,
    seed,
    allowDevCommands: true,
    start: buildStart({
      ...depot,
      floorItems: [],
      actors: [
        { id: 2, position: { x: 13, y: 10 }, templateId: "creature.settler" },
        { id: 3, position: { x: 11, y: 9 }, templateId: "creature.medic" },
        { id: 4, position: { x: 12, y: 12 }, templateId: "creature.merchant" },
      ],
    }),
  });
}
function run(game: Game, command: Command) {
  const result = game.execute(command);
  expect(result, JSON.stringify(command)).toMatchObject({ ok: true });
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}
const talk = (target: number) => ({ ...player, type: "talk", target }) as const;
const reply = (node: string, choice: string) =>
  ({ ...player, type: "dialogChoose", node, choice }) as const;
const leave = { ...player, type: "endInteraction" } as const;
const east = { ...player, type: "move", direction: "east" } as const;

it("holds the queue while dialogue options are open and spends fixed time when it ends", () => {
  const game = factory();
  const before = game.state.location.entities[2]!.actor!.nextActAt;
  expect(resolveBump(game.state, depotContent, game.actorAt, 1, "east")).toEqual(talk(2));
  run(game, talk(2));
  expect(game.state.core.time).toBe(0);
  expect(game.state.location.entities[2]?.actor?.nextActAt).toBe(before);
  expect(game.execute(east)).toMatchObject({ ok: false, reason: "command.interactionActive" });
  expect(game.execute({ ...player, type: "attack", target: 2 })).toMatchObject({
    ok: false,
    reason: "command.interactionActive",
  });
  expect(game.execute(reply("hello", "not-offered"))).toMatchObject({
    ok: false,
    reason: "command.dialogChoiceUnavailable",
  });
  run(game, reply("hello", "directions"));
  expect(game.execute(reply("hello", "directions")).ok).toBe(false);
  expect(game.state.core.interaction).toMatchObject({ nodeId: "directions" });
  expect(game.state.core.time).toBe(0);
  run(game, reply("directions", "bye"));
  expect(game.state.core.interaction).toBeUndefined();
  expect(game.state.core.time).toBe(ACTION_COST.talk + 2 * ACTION_COST.dialogChoose);
});

it("unlocks a conditional gift once and reproduces the dialogue and reputation in replay", () => {
  const record = recordGame(factory("dialog-world"));
  const heroGame = record.game;
  const commands: Command[] = [];
  const play = (command: Command) => {
    commands.push(command);
    return run(heroGame, command);
  };
  const at = (x: number, y: number) => play({ ...player, type: "dev.teleport", to: { x, y } });
  at(11, 10);
  play(talk(3));
  expect(heroGame.execute(reply("hello", "gift")).ok).toBe(false);
  play(leave);
  // The guide wanders. Use the deterministic position it has at this point in the scenario.
  const guide = heroGame.state.location.entities[2]!.position!;
  const nearby = neighbors(heroGame.state.location, guide).find(
    (point) =>
      tileAt(depotContent, heroGame.state.location, point)?.passable &&
      (heroGame.actorAt(point) === undefined || heroGame.actorAt(point) === 1),
  )!;
  at(nearby.x, nearby.y);
  play({ ...player, type: "dev.dialog", dialog: "dialog.settler" });
  play(reply("hello", "directions"));
  expect(play(reply("directions", "help"))).toContainEqual(
    expect.objectContaining({ type: "reputationChanged", after: 10 }),
  );
  play(leave);
  at(11, 10);
  play(talk(3));
  play(reply("hello", "gift"));
  expect(
    heroGame.state.location.entities[1]?.inventory?.items.filter(
      ({ templateId }) => templateId === "item.medkit",
    ),
  ).toHaveLength(1);
  play(leave);
  play(talk(3));
  expect(heroGame.state.core.interaction).toMatchObject({ nodeId: "thanks" });
  expect(heroGame.execute(reply("hello", "gift")).ok).toBe(false);
  play(leave);
  const replay = parseReplay(JSON.stringify(record.replay()));
  expect(replay?.commands).toEqual(commands);
  expect(replayScenario(factory, replay!).hash).toBe(stateHash(heroGame.state));
});

it("makes the faction hostile after an attack and debits a second penalty for a kill", () => {
  const game = factory();
  const victim = game.state.location.entities[2]!;
  run(game, { ...player, type: "attack", target: victim.id });
  const core = game.state.core;
  expect(core.factions?.["faction.settlers"]).toBeLessThanOrEqual(-30);
  expect(
    areHostile(
      depotContent,
      game.state.location.entities[1]!,
      game.state.location.entities[3]!,
      core,
    ),
  ).toBe(true);
  expect(game.execute(talk(2))).toMatchObject({ ok: false, reason: "command.noTalker" });

  const weak = factory();
  run(weak, { ...player, type: "dev.setHealth", target: 2, hp: 1 });
  for (let turns = 0; turns < 6 && weak.state.location.entities[2]; turns += 1) {
    run(weak, { ...player, type: "attack", target: 2 });
  }
  expect(weak.state.location.entities[2]).toBeUndefined();
  expect(weak.state.core.factions?.["faction.settlers"]).toBeLessThanOrEqual(-60);
});

it("round-trips an open node and restores the screen, text and filtered options", async () => {
  const game = factory();
  run(game, talk(2));
  run(game, reply("hello", "directions"));
  const saves = new SaveService(
    createMemorySaveStorage(),
    depotContent,
    () => crypto.randomUUID(),
    () => 0,
    () => 0,
  );
  const saved = await saves.save(game, "manual", "Диалог");
  const imported = await saves.import(await saves.export(saved.id));
  const restored = await saves.load(imported.id, (snapshot) => loadGame(snapshot, depotContent));
  expect(restored.snapshot()).toEqual(game.snapshot());
  const term = new MemoryTerminal(42, 12);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, restored, depotContent, text));
  expect(term.toText()).toContain("Каменистая");
  expect(term.toText()).toMatchSnapshot("open and wrapped");
  stack.handle({ type: "scrollText", delta: 1 });
  expect(term.toText()).toMatchSnapshot("scrolled");
  stack.handle({ type: "selectNumber", number: 1 });
  expect(restored.state.core.interaction).toMatchObject({ nodeId: "help" });
  stack.handle({ type: "cancel" });
  expect(restored.state.core.interaction).toBeUndefined();
  const broken = encodeSave("broken", game.snapshot()).replace(
    '"nodeId":"directions"',
    '"nodeId":"unknown"',
  );
  expect(decodeSave(broken, depotContent)).toEqual({ ok: false, reason: "save.invalid" });
});

it("hides an unavailable choice and accepts mouse and arrow navigation", () => {
  const game = factory();
  const term = new MemoryTerminal(80, 21);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "talk" });
  expect(term.toText()).toMatchSnapshot("choose a speaker");
  stack.handle({ type: "move", direction: "northWest" });
  expect(term.toText()).toContain("ФЕЛЬДШЕР");
  expect(term.toText()).not.toContain("Меня прислал");
  expect(term.toText()).toMatchSnapshot("short with a hidden reply");
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("До встречи"));
  stack.handle({ type: "pointer", kind: "click", cell: { x: 8, y: row } });
  expect(game.state.core.interaction).toBeUndefined();
});

it("migrates a version-six save with an open dialogue and an accumulated turn cost", () => {
  const saved = decodeSave(dialogFixture, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const game = loadGame(saved.value.snapshot, depotContent);
  expect(game.state.core.interaction).toMatchObject({ kind: "dialog", nodeId: "directions" });
  expect(game.state.core.factions?.["faction.settlers"]).toBe(10);
  run(game, leave);
  expect(game.state.core.time).toBe(200);
});

it("validates graph destinations, reachability and unconditional exits", () => {
  const valid = (key: string) => text.has(key);
  expect(validateDialogs(depotContent, valid)).toEqual([]);
  function check(
    nodes:
      | NonNullable<(typeof depotContent.dialogs)["dialog.medic"]>["nodes"]
      | Record<
          string,
          { textKey: string; choices: { id: string; textKey: string; next?: string }[] }
        >,
  ) {
    return validateDialogs(
      {
        ...depotContent,
        dialogs: {
          ...depotContent.dialogs,
          "dialog.medic": { starts: [{ node: "hello" }], nodes },
        },
      },
      valid,
    );
  }
  const choice = { id: "leave", textKey: "dialog.bye" };
  const root = { textKey: "dialog.medic.hello", choices: [choice] };
  expect(() => check({ hello: { ...root, choices: [{ ...choice, next: "missing" }] } })).toThrow(
    /unknown node/u,
  );
  expect(() => check({ hello: root, unreachable: root })).toThrow(/unreachable node/u);
  expect(check({ hello: { ...root, choices: [{ ...choice, next: "hello" }] } })).toHaveLength(1);
});
