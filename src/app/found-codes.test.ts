import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { doorAt } from "../sim/rules/terrain";
import { decodeSave, encodeSave } from "../sim/save/codec";
import savedCodes from "../sim/save/examples/v47.json?raw";
import { noteCodes } from "../sim/security/codes";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createNotebook } from "../ui/screens/notebook";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";

const hero = { actor: 1 } as const;
const text = createTranslator("ru", ruMessages, ruLexicon);
const lab = "location.lab.basement";
const labDoor = { x: 7, y: 3 };
const factory = (seed: string) => createDepotGame(seed, { allowDevCommands: true });

function run(game: Game, ...commands: Command[]) {
  for (const command of commands) {
    const result = game.execute(command);
    if (!result.ok) {
      throw new Error(JSON.stringify({ command, reason: result.reason }));
    }
  }
}

function atLabDoor(game: Game) {
  run(
    game,
    { ...hero, type: "dev.goto", location: lab },
    { ...hero, type: "dev.teleport", to: { x: labDoor.x + 1, y: labDoor.y } },
  );
  return doorAt(game.state.location, labDoor)!.codeLock!.codeKey;
}

function mount(game: Game, cols = 120, rows = 40) {
  const term = new MemoryTerminal(cols, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  return { term, stack };
}

function cellsOf(term: MemoryTerminal, words: string) {
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes(words));
  expect(y, words).toBeGreaterThanOrEqual(0);
  const x = rows[y]!.indexOf(words);
  return Array.from(words, (_, index) => term.cellAt(x + index, y));
}

function read(game: Game) {
  const raw = encodeSave("codes", game.snapshot());
  const saved = decodeSave(raw, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  return saved.value.snapshot;
}

it("notes a code from a letter, learns its door and crosses it out with the lock", () => {
  const recording = recordGame(factory("noted"));
  const game = recording.game;
  const key = atLabDoor(game);
  expect(game.state.core.codes).toBeUndefined();
  run(game, { ...hero, type: "dev.noteCodes", places: false });
  expect(game.state.core.codes?.[key]).toEqual({ location: lab, at: game.state.core.time });
  run(game, { ...hero, type: "dev.advanceTime", ticks: 600 });
  run(game, { ...hero, type: "dev.noteCodes", places: true });
  const noted = game.state.core.codes?.[key];
  expect(noted).toMatchObject({ place: "door.labService.name" });
  expect(noted!.at).toBeLessThan(game.state.core.time);

  run(game, { ...hero, type: "interact", target: labDoor });
  for (const digit of String(game.state.core.flags?.[key])) {
    run(game, { ...hero, type: "keypadPress", digit: Number(digit) });
  }
  run(game, { ...hero, type: "keypadSubmit" });
  expect(game.state.core.spentLocks).toEqual({ [key]: "opened" });
  expect(loadGame(read(game), depotContent).state).toEqual(game.state);
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("notes the code together with the letter that tells it", () => {
  const game = factory("letter");
  const key = atLabDoor(game);
  const code = { kind: "code", key } as const;
  const core = structuredClone(game.state.core) as Parameters<typeof noteCodes>[0];
  noteCodes(core, lab, { code });
  noteCodes(core, lab, { code: { ...code, place: "door.labService.name" } });
  noteCodes(core, lab, { code });
  expect(core.codes).toEqual({
    [key]: { location: lab, at: core.time, place: "door.labService.name" },
  });
});

it("reads a save with noted codes, spent locks and typed messages", () => {
  const saved = decodeSave(savedCodes, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { core } = loadGame(saved.value.snapshot, depotContent).state;
  expect(Object.values(core.codes!).some(({ place }) => place)).toBe(true);
  expect(Object.values(core.codes!).some(({ place }) => !place)).toBe(true);
  expect(Object.values(core.spentLocks!)).toEqual(["opened"]);
  expect(core.log.some(({ kind }) => kind === "quest")).toBe(true);
  expect(core.log.every(({ place }) => place)).toBe(true);
  for (const broken of [
    { codes: { "quest.code": { location: lab, at: -1 } } },
    { spentLocks: { "quest.code": "melted" } },
  ]) {
    const snapshot = { ...saved.value.snapshot, core: { ...core, ...broken } };
    expect(decodeSave(encodeSave("broken", snapshot as never), depotContent).ok).toBe(false);
  }
});

it("shows the leaf only for useful codes: the own one, unknown ones, or none", () => {
  const game = factory("leaf");
  const key = atLabDoor(game);
  run(game, { ...hero, type: "interact", target: labDoor });
  const digits = [...String(game.state.core.flags?.[key])].join(" ");
  const { term, stack } = mount(game);
  expect(term.toText()).not.toContain(digits);
  const note = (places: boolean) => {
    run(
      game,
      { ...hero, type: "endInteraction" },
      { ...hero, type: "dev.noteCodes", places },
      { ...hero, type: "interact", target: labDoor },
    );
    stack.requestRender();
  };
  const centered = term
    .toText()
    .split("\n")
    .find((row) => row.includes("СЛУЖЕБНАЯ"))!;
  expect(centered.indexOf("СЛУЖЕБНАЯ")).toBeGreaterThan(45);

  note(false);
  expect(term.toText()).toContain(digits);
  expect(cellsOf(term, "???").every((cell) => cell?.fg === "bookRed")).toBe(true);

  note(true);
  expect(term.toText()).toContain(digits);
  expect(term.toText()).not.toContain("???");
  expect(term.toText()).toContain("служебная");
});

it("crosses out only the codes whose door is known, red for a broken one", () => {
  const game = factory("book");
  const key = atLabDoor(game);
  const digits = [...String(game.state.core.flags?.[key])].join(" ");
  const pen = (spent: "opened" | "broken" | undefined, place: boolean) => {
    const snapshot = structuredClone(game.snapshot()) as unknown as {
      core: Record<string, unknown>;
    };
    snapshot.core.codes = {
      [key]: { location: lab, at: 0, ...(place && { place: "door.labService.name" }) },
    };
    if (spent) {
      snapshot.core.spentLocks = { [key]: spent };
    }
    const { term, stack } = mount(loadGame(snapshot as never, depotContent));
    stack.handle({ type: "openJournal" });
    for (let step = 0; step < 4 && !term.toText().includes("ЗАПИСНАЯ КНИЖКА"); step += 1) {
      stack.handle({ type: "switchPanel" });
    }
    return cellsOf(term, digits)[0]?.struck;
  };
  expect(pen(undefined, true)).toBeUndefined();
  expect(pen("opened", true)).toBe("bookInk");
  expect(pen("broken", true)).toBe("bookRed");
  expect(pen("broken", false)).toBeUndefined();
});

it("keeps the notebook out of the journal until there is a code", () => {
  const game = factory("empty-book");
  const { term, stack } = mount(game);
  stack.handle({ type: "openJournal" });
  for (let step = 0; step < 4; step += 1) {
    expect(term.toText()).not.toContain("ЗАПИСНАЯ КНИЖКА");
    stack.handle({ type: "switchPanel" });
  }
});

it("moves bookmarks along with the open one when they do not fit the book", () => {
  const flags: Record<string, string> = {};
  const codes: Record<string, unknown> = {};
  const total = 30;
  for (let index = 0; index < total; index += 1) {
    flags[`quest.code${index}`] = String(1000 + index);
    codes[`quest.code${index}`] = { location: `location.extra${index}`, at: index };
  }
  const game = { state: { core: { flags, codes }, location: { id: "location.extra15" } } };
  const names = Object.fromEntries(
    Array.from({ length: total }, (_, index) => [`location.extra${index}.name`, `Место ${index}`]),
  );
  const extra = createTranslator("ru", { ...ruMessages, ...names }, ruLexicon);
  const book = createNotebook(game as unknown as Game, depotContent, extra);
  const render = () => {
    const term = new MemoryTerminal(80, 25);
    book.render(term);
    term.flush();
    return term.toText();
  };
  book.enter();
  expect(render()).toContain("МЕСТО 15");
  expect(render()).toContain("1 0 1 5");
  expect(render()).toMatch(/▲ ещё \d+/u);
  expect(render()).toMatch(/▼ ещё \d+/u);
  for (let step = 0; step < 14; step += 1) {
    book.onAction({ type: "move", direction: "south" });
    expect(render()).toContain(`МЕСТО ${16 + step}`);
  }
  expect(render()).not.toContain("▼ ещё");
  const above = Number(/▲ ещё (\d+)/u.exec(render())![1]);
  expect(above + render().match(/МЕСТО/gu)!.length).toBe(total);
  book.onAction({ type: "move", direction: "south" });
  expect(render()).toContain("1 0 0 0");
  expect(render()).not.toContain("▲ ещё");
});
