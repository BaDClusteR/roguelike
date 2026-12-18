import transcriptFixture from "../sim/save/examples/v39.json?raw";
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
import { dialogView } from "../sim/dialog/dialog";
import { parseDialog } from "../sim/dialog/parse";
import type { DialogTemplate } from "../sim/dialog/types";
import type { ContentRegistry } from "../sim/templates";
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
import { replyRows, speechParts, transcript } from "../ui/screens/dialog-lines";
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
  expect(heroGame.state.core.interaction).toMatchObject({ lines: ["hello.1"] });
  expect(showDialog(heroGame).term.toText()).toContain("Береги себя.");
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
  // The place was renamed or deleted in the text of the conversation after the save.
  const reopened = decodeSave(broken, depotContent);
  if (!reopened.ok) {
    throw new Error(reopened.reason);
  }
  const renamed = loadGame(reopened.value.snapshot, depotContent);
  expect(renamed.state.core.interaction).toMatchObject({ nodeId: "hello" });
  expect(showDialog(renamed).term.toText()).toContain("Снова в дорогу?");
  run(renamed, reply("hello", "bye"));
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

it("validates destinations, reachability and endless jumps", () => {
  const valid = (key: string) => text.has(key);
  expect(() => validateDialogs(depotContent, valid)).not.toThrow();
  const check = (nodes: DialogTemplate["nodes"]) => () =>
    validateDialogs(
      {
        ...depotContent,
        dialogs: { ...depotContent.dialogs, "dialog.medic": { start: "hello", nodes } },
      },
      valid,
    );
  const goto = (node: string) => ({ type: "goto", node }) as const;
  expect(check({ hello: [] })).not.toThrow();
  expect(check({ hello: [goto("missing")] })).toThrow(/unknown node/u);
  expect(check({ hello: [], unreachable: [] })).toThrow(/unreachable node/u);
  expect(check({ hello: [goto("echo")], echo: [goto("hello")] })).toThrow(/endless goto/u);
});

function showDialog(game: Game, cols = 80, rows = 25) {
  const term = new MemoryTerminal(cols, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  function cell(value: string) {
    const lines = term.toText().split("\n");
    const y = lines.findIndex((row) => row.includes(value));
    expect(y, value).toBeGreaterThanOrEqual(0);
    const x = lines[y]!.indexOf(value);
    return { x, y, color: term.cellAt(x, y)?.fg };
  }
  return { term, stack, cell };
}

it("shows the medic's checks, archives both speakers and retains the exchange across saves", () => {
  const game = factory();
  run(game, talk(3));
  const { term, stack, cell } = showDialog(game);
  expect(cell("Интеллект 5").color).toBe("ok");
  expect(cell("Пси 12").color).toBe("psi");
  expect(cell("нейтрален").color).toBe("faint");
  expect(cell("уйти").color).toBe("dim");
  expect(cell("Покажи руки").color).toBe("hero");
  expect(cell("вытирает руки").color).toBe("dim");
  const option = cell("На халате кровь.");
  stack.handle({ type: "pointer", kind: "click", cell: option });
  expect(cell("КУРЬЕР").color).toBe("dim");
  expect(cell("На халате кровь.").color).toBe("dim");
  expect(cell("Покажи руки").color).toBe("dim");
  expect(cell("вытирает руки").color).toBe("faint");
  expect(cell("След ведёт").color).toBe("tech");
  expect(term.toText()).toMatchSnapshot("medical clue");
  const loaded = decodeSave(encodeSave("dialog", game.snapshot()), depotContent);
  if (!loaded.ok) {
    throw new Error(loaded.reason);
  }
  expect(showDialog(loadGame(loaded.value.snapshot, depotContent)).term.toText()).toBe(
    term.toText(),
  );
  stack.handle({ type: "confirm" });
  expect(cell("След ведёт").color).toBe("ok");
  stack.handle({ type: "cancel" });
  run(game, talk(3));
  expect(showDialog(game).term.toText()).not.toContain("КУРЬЕР");
});

it("uses effective stats and remaining psi to filter replies in both the engine and the menu", () => {
  const game = factory();
  run(game, { ...player, type: "dev.setStat", attribute: "intelligence", value: 4 });
  run(game, { ...player, type: "dev.setPsi", points: 11 });
  run(game, talk(3));
  const { term } = showDialog(game);
  expect(term.toText()).not.toMatch(/Интеллект|Пси 12|На халате кровь/u);
  for (const id of ["blood", "echo"]) {
    expect(game.execute(reply("hello", id))).toMatchObject({
      ok: false,
      reason: "command.dialogChoiceUnavailable",
    });
  }
});

it("lets Tab scroll a long conversation without choosing replies or advancing time", () => {
  const game = factory();
  run(game, talk(3));
  const { term, stack } = showDialog(game, 80, 16);
  expect(stack.wantsTab).toBe(true);
  stack.handle({ type: "selectNumber", number: 3 });
  expect(game.state.core.interaction).toMatchObject({ nodeId: "echo" });
  expect(game.state.location.entities[1]?.psi?.points).toBe(20);
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("↓");
  const latest = term.toText();
  const before = game.snapshot();
  stack.handle({ type: "switchPanel" });
  stack.handle({ type: "move", direction: "north" });
  expect(term.toText()).not.toBe(latest);
  stack.handle({ type: "scrollText", delta: -1 });
  stack.handle({ type: "scrollText", delta: -1 });
  expect(term.toText()).toContain("Покажи руки");
  expect(game.snapshot()).toEqual(before);
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toBe(latest);
});

it("keeps the transcript of an older save and skips words that are gone", () => {
  const saved = decodeSave(transcriptFixture, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  expect(saved.value.snapshot.core.interaction).toMatchObject({
    history: [{ node: "hello", choice: "directions" }],
  });
  expect(showDialog(loadGame(saved.value.snapshot, depotContent), 80, 45).term.toText()).toContain(
    "КУРЬЕР",
  );
  const broken = (choice: string) =>
    decodeSave(
      transcriptFixture.replace('"choice": "directions"', `"choice": ${choice}`),
      depotContent,
    );
  const edited = broken('"forgotten"');
  if (!edited.ok) {
    throw new Error(edited.reason);
  }
  expect(
    showDialog(loadGame(edited.value.snapshot, depotContent), 80, 45).term.toText(),
  ).not.toContain("КУРЬЕР");
  expect(broken("5")).toEqual({ ok: false, reason: "save.invalid" });
});

it("labels trading and reflects faction standing in the header", () => {
  const game = factory();
  run(game, { ...player, type: "dev.teleport", to: { x: 12, y: 11 } });
  run(game, { ...player, type: "dev.reputation", faction: "faction.settlers", value: 30 });
  run(game, talk(4));
  const { cell } = showDialog(game);
  expect(cell("торговля").color).toBe("dim");
  expect(cell("дружелюбен").color).toBe("ok");
});

it("wraps the selection across multiple lines and accepts clicks on a continuation", () => {
  const game = factory();
  run(game, talk(2));
  run(game, reply("hello", "directions"));
  const { stack, term, cell } = showDialog(game, 42, 12);
  stack.handle({ type: "move", direction: "north" });
  expect(term.toText()).toContain("› 3. До встречи.");
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "pointer", kind: "click", cell: cell("у фельдшера?") });
  expect(game.state.core.interaction).toMatchObject({ nodeId: "help" });
});

it("draws the actions in brackets darker than the words around them", () => {
  expect(speechParts("[Ищет ключ.] Вот. \\[не действие\\] [Кивает.]")).toEqual([
    { text: "Ищет ключ.", action: true },
    { text: " Вот. [не действие] ", action: false },
    { text: "Кивает.", action: true },
  ]);
  const { dialog, texts } = parseDialog(
    "dialog.medic",
    ":hello\n[Отпирает шкафчик.] Держи {item.medkit:acc}.\n* hello [Молча взять.] Спасибо.",
    "test.dlg",
  );
  const content: ContentRegistry = { ...depotContent, dialogs: { "dialog.medic": dialog } };
  const words = createTranslator("ru", { ...ruMessages, ...texts }, ruLexicon);
  const game = factory();
  const context = { state: game.state, subject: game.state.location.entities[1], content };
  const { lines, choices } = dialogView(
    { kind: "dialog", npcId: 2, dialogId: "dialog.medic", nodeId: "hello" },
    context,
  );
  const said = { kind: "dialog", npcId: 2, dialogId: "dialog.medic", nodeId: "hello" } as const;
  const active = transcript(context, words, said, lines, "creature.medic.name", 60);
  expect(active.rows[0]?.parts).toEqual([
    { text: "Отпирает шкафчик.", tone: "dim" },
    { text: " Держи аптечку.", tone: "hero" },
  ]);
  const past = {
    ...said,
    history: [{ node: "hello", choice: choices[0]!.id }],
  };
  const { rows } = transcript(context, words, past, [], "creature.medic.name", 60);
  expect(rows.flatMap(({ parts }) => parts ?? []).map(({ tone }) => tone)).toEqual([
    "faint",
    "dim",
    "faint",
    "dim",
  ]);
  expect(replyRows(choices, context, words, 60)[0]?.parts).toEqual([
    { text: "1. ", action: false },
    { text: "Молча взять.", action: true },
    { text: " Спасибо.", action: false },
  ]);
});

it("marks a psi item in violet and omits conditions from inactive branches", () => {
  const game = factory();
  run(game, { ...player, type: "dev.give", templateId: "item.parcel", count: 1 });
  const content = {
    ...depotContent,
    items: {
      ...depotContent.items,
      "item.parcel": { ...depotContent.items["item.parcel"], tone: "psi" as const },
    },
  };
  const rows = replyRows(
    [
      {
        id: "deliver",
        textKey: "dialog.contact.deliver",
        next: "received",
        if: {
          type: "any",
          of: [
            { type: "stat", stat: "intelligence", atLeast: 10 },
            { type: "hasItem", item: "item.parcel" },
          ],
        },
      },
    ],
    { state: game.state, subject: game.state.location.entities[1], content },
    text,
    70,
  );
  expect(rows[0]?.labels).toEqual([{ value: "Посылка", color: "psi" }]);
});
