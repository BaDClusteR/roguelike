import { expect, it } from "vitest";
import { generatedDungeons } from "../content/dungeons";
import { depot, depotContent } from "../content/depot";
import { memoSections, memoTexts } from "../content/memo";
import { signColumns } from "../content/memo/signs";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Point } from "../sim/core/geometry";
import { createGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { createDepotGame } from "./new-game";
import type { ContentRegistry } from "../sim/templates";
import { buildStart } from "../sim/world/build-location";
import { bindings } from "../ui/input/bindings";
import type { InputAction } from "../ui/input/input";
import { createMemo } from "../ui/memo";
import type { MemoRecord } from "../sim/rules/memo";
import { openMemoTopics } from "../sim/rules/memo";
import type { GameEvent } from "../sim/events/event";
import { memoParts } from "../ui/memo-text";
import { MemoryTerminal } from "../ui/memory-terminal";
import { remainsGlyph } from "../ui/remains";
import { keySheet, sheetLabels } from "../ui/screens/help-keys";
import { MEMO_PAGE, MEMO_SEAM, memoPageHeight } from "../ui/screens/help-memo";
import { createHelpScreen } from "../ui/screens/help-screen";
import type { HelpOptions } from "../ui/screens/help-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen, exitGlyph } from "../ui/screens/world-screen";
import { terminalGlyph } from "../ui/facility-power";
import { isColorId } from "../ui/theme";

const text = createTranslator("ru", ruMessages, ruLexicon);
const content: ContentRegistry = depotContent;
const topics = memoSections.flatMap((section) => section.topics);

function memory(record: MemoRecord = {}) {
  return {
    saved: record,
    record: () => record,
    markRead(topic: string) {
      record[topic] = "read";
    },
  };
}

function openHelp(options: HelpOptions = {}, cols = 80, rows = 25) {
  const term = new MemoryTerminal(cols, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push({ onAction: () => {}, render: (target) => target.put(0, 0, "~", "dim") });
  stack.push(createHelpScreen(stack, text, options));
  const send = (...actions: InputAction[]) => actions.forEach((action) => stack.handle(action));
  const click = (label: string) => {
    const lines = term.toText().split("\n");
    const y = lines.findIndex((line) => line.includes(label));
    send({ type: "pointer", kind: "click", cell: { x: lines[y]!.indexOf(label), y } } as never);
  };
  return { term, stack, send, click };
}

const tab = { type: "switchPanel" } as const;
const east = { type: "move", direction: "east" } as const;
const west = { type: "move", direction: "west" } as const;
const south = { type: "move", direction: "south" } as const;

it.each([
  [80, 25],
  [120, 40],
])("shows keys, signs and the memo in a %s × %s grid", (cols, rows) => {
  const { term, send } = openHelp({ memo: createMemo(memoSections, memory()) }, cols, rows);
  expect(term.toText()).toMatchSnapshot("keys");
  send(tab);
  const signs = term.toText();
  expect(signs).toMatchSnapshot("signs");
  send(tab);
  const memoPage = term.toText();
  expect(memoPage).toMatchSnapshot("memo");
  expect(term.toColorMap()).toMatchSnapshot("memo colors");
  send(tab);
  expect(term.toText()).toContain("ДВИЖЕНИЕ");
  // Shift+Tab goes the other way round.
  send({ type: "switchPanel", back: true });
  // The same page, only the topic is no longer new.
  const plain = (page: string) => page.replaceAll("•", " ");
  expect(plain(term.toText())).toBe(plain(memoPage));
  send({ type: "switchPanel", back: true });
  expect(term.toText()).toBe(signs);
  send({ type: "cancel" });
  expect(term.toText()).not.toContain("ДВИЖЕНИЕ");
});

it("gives every bound action a place on the key sheet", () => {
  const shown = new Set(sheetLabels());
  // The directions are drawn as a block and the help key closes the sheet itself.
  const elsewhere = new Set(["move", "help"]);
  const missing = bindings.filter(({ label }) => !shown.has(label) && !elsewhere.has(label));
  expect(missing.map(({ label }) => label)).toEqual([]);
  for (const label of shown) {
    expect(bindings.some((binding) => binding.label === label)).toBe(true);
  }
  for (const label of keySheet.flatMap(({ groups }) => groups.flatMap(({ labels }) => labels))) {
    expect([...text.t(`ui.help.${label}`)].length).toBeLessThanOrEqual(14);
  }
});

it("draws the signs the way the map does", () => {
  const signs = signColumns.flatMap((groups) => groups.flatMap((group) => group.signs));
  const has = (ch: string, fg: string) =>
    expect(signs.some((sign) => sign.ch === ch && sign.fg === fg)).toBe(true);
  for (const { fg, key } of signs) {
    expect(isColorId(fg)).toBe(true);
    expect([...text.t(key)].length).toBeLessThanOrEqual(22);
  }
  const human = { templateId: "creature.bandit" } as const;
  for (const body of [
    human,
    { ...human, charred: true },
    { ...human, skeleton: true },
    { templateId: "creature.cyborg" },
  ] as Parameters<typeof remainsGlyph>[1][]) {
    const { ch, fg } = remainsGlyph(content, body);
    has(ch, fg);
  }
  has(exitGlyph.down, "item");
  has(exitGlyph.overworld, "item");
  has(terminalGlyph, "tech");
  for (const groups of signColumns) {
    const rows = groups.reduce((sum, group) => sum + group.signs.length + 2, -1);
    expect(rows).toBeLessThanOrEqual(19);
  }
});

it("keeps every page of the memo inside its frame", () => {
  expect(new Set(topics.map(({ id }) => id)).size).toBe(topics.length);
  for (const { id, titleKey, pages } of topics) {
    expect([...text.t(titleKey)].length, id).toBeLessThanOrEqual(MEMO_SEAM - 7);
    for (const page of pages) {
      expect(memoPageHeight(text, page), page.textKey).toBeLessThanOrEqual(MEMO_PAGE.height);
      for (const row of page.picture?.rows ?? []) {
        expect([...row].length, page.textKey).toBeLessThanOrEqual(MEMO_PAGE.width);
      }
      for (const { ch, fg } of Object.values(page.picture?.signs ?? {})) {
        expect([...ch].length).toBe(1);
        expect(isColorId(fg), `${page.textKey}: ${fg}`).toBe(true);
      }
    }
  }
});

it("has no broken marks in the memo and names only things that exist", () => {
  for (const [key, value] of Object.entries(memoTexts)) {
    const shown = memoParts(text, value)
      .map((part) => part.text)
      .join("");
    expect(shown, key).not.toMatch(/\[[a-zA-Z]+\||\|[^ ]*\]/u);
  }
  const known: Readonly<Record<string, (id: string) => boolean>> = {
    item: (id) => id in (content.items ?? {}),
    effectId: (id) => id in (content.effects ?? {}),
    terminal: (id) => id in (content.terminals ?? {}),
    location: (id) =>
      id === content.overworld?.id || generatedDungeons.some((dungeon) => dungeon.id === id),
  };
  for (const { id, opens } of topics) {
    for (const [field, value] of (opens ?? []).flatMap(({ where }) =>
      Object.entries(where ?? {}),
    )) {
      if (known[field]) {
        expect(known[field](String(value)), `${id}: ${String(value)}`).toBe(true);
      }
    }
  }
});

it("shows open topics and gives no hint at closed ones", () => {
  const memo = createMemo(memoSections, memory({ melee: "opened" }));
  const { term } = openHelp({ memo, tab: "memo" });
  expect(term.toText()).toContain("ОСНОВЫ");
  expect(term.toText()).toContain("Ближний бой");
  expect(term.toText()).not.toContain("Стрельба");
  expect(term.toText()).not.toContain("ЛЮДИ");
  expect(term.toText()).not.toMatch(/▒|\d\/\d|§/u);
});

it("leads from page to page and marks a topic read on its last page", () => {
  const storage = memory();
  const memo = createMemo(memoSections, storage);
  const { term, send, click } = openHelp({ memo, tab: "memo" });
  const first = memoSections[0]!.topics[0]!;
  expect(term.toText()).toContain("1 из 2");
  expect(memo.isUnread(first)).toBe(true);
  send(east);
  expect(term.toText()).toContain("2 из 2");
  expect(memo.isUnread(first)).toBe(false);
  expect(storage.saved).toEqual({ [first.id]: "read" });
  send(east);
  expect(term.toText()).toContain("ХОД И ВРЕМЯ");
  send(west);
  expect(term.toText()).toContain("То, что помнится");
  send(south, south);
  expect(term.toText()).toContain("РУКИ И НОГИ");
  click("Записи");
  expect(term.toText()).toContain("Дневник и журнал");
  click("КЛАВИШИ");
  expect(term.toText()).toContain("ДВИЖЕНИЕ");
});

it("starts with the first unread topic and survives a record of another version", () => {
  const record = { map: "read", time: "read", "topic.from.the.future": "opened" } as const;
  const storage = memory({ ...record });
  const memo = createMemo(memoSections, storage);
  const { term } = openHelp({ memo, tab: "memo" });
  expect(term.toText()).toContain("РУКИ И НОГИ");
  memo.markRead(memoSections[0]!.topics[2]!);
  expect(storage.saved).toEqual({ ...record, hands: "read" });
  // Without a running game the memo is only leafed through.
  const shelf = createMemo(memoSections, { record: () => storage.saved });
  expect(shelf.hasUnread).toBe(false);
  expect(shelf.isOpen(memoSections[0]!.topics[0]!)).toBe(true);
});

it("announces a new topic in the journal and opens it with the help key", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const game = createGame({
    content: depotContent,
    seed: "world-screen",
    start: buildStart({ ...depot, actors: [] }),
    allowDevCommands: true,
  });
  const memo = createMemo(memoSections, {
    record: () => game.state.core.memo,
    markRead: (topic) => void game.execute({ type: "readMemo", actor: 1, topic }),
  });
  stack.push(createWorldScreen(stack, game, depotContent, text, { memo }));
  stack.handle({ type: "openHelp" });
  expect(term.toText()).toContain("ДВИЖЕНИЕ");
  stack.handle({ type: "cancel" });

  stack.handle({ type: "pickUp" });
  stack.handle({ type: "confirm" });
  // The search of the pile stays open after taking; the Courier closes it.
  stack.handle({ type: "cancel" });
  expect(game.state.core.memo).toEqual({ load: "opened" });
  expect(term.toText()).toMatch(/Памятка, «Груз»/u);
  expect(term.toText()).toContain("F1 — памятка");
  stack.handle({ type: "openHelp" });
  expect(term.toText()).toContain("ГРУЗ");
  expect(term.toText()).toContain("Опись груза");
  stack.handle(east);
  stack.handle({ type: "cancel" });
  expect(game.state.core.memo).toEqual({ load: "read" });
  // Once it is read, the key opens the usual sheet again.
  expect(term.toText()).toContain("F1 — справка");
  stack.handle({ type: "openHelp" });
  expect(term.toText()).toContain("ДВИЖЕНИЕ");
});

it("opens topics by the events of the Courier and not of the others", () => {
  const game = createGame({
    content: depotContent,
    seed: "memo-events",
    start: buildStart({ ...depot, actors: [] }),
  });
  const state = game.snapshot();
  const view = (lighting: "lit" | "dark" = "lit") => ({
    core: state.core,
    location: { ...state.locations[0]!, lighting },
  });
  const observe = (
    event: GameEvent,
    where = view(),
    sees: (point: Point) => boolean = () => false,
  ) =>
    openMemoTopics(where, event, depotContent, sees).map((opened) =>
      opened.type === "memoOpened" ? opened.topic : "",
    );
  const owner = { id: 1, position: { x: 0, y: 0 } };
  const equipped = (actor: number, item: "item.pistol" | "item.knife") =>
    ({ type: "itemEquipped", actor, at: 0, owner, item, count: 1 }) as const;
  expect(observe(equipped(2, "item.pistol"))).toEqual([]);
  expect(observe(equipped(1, "item.knife"))).toEqual([]);
  expect(observe(equipped(1, "item.pistol"))).toEqual(["shooting"]);
  expect(observe(equipped(1, "item.pistol"))).toEqual([]);
  const weather = (kind: "clear" | "fog") =>
    ({ type: "weatherChanged", actor: 1, at: 0, weather: kind }) as const;
  expect(observe(weather("clear"))).toEqual([]);
  expect(observe(weather("fog"))).toEqual(["weather"]);
  const entered = { type: "locationEntered", actor: 1, at: 0, location: "location.lab.1" } as const;
  expect(observe(entered, view("lit"))).toEqual([]);
  expect(observe(entered, view("dark"))).toEqual(["darkness"]);
  const gaveUp = {
    type: "moraleChanged",
    actor: 2,
    at: 0,
    subject: { id: 2, position: { x: 5, y: 5 } },
    outcome: "surrender",
    xp: 0,
  } as const;
  expect(observe(gaveUp)).toEqual([]);
  expect(observe(gaveUp, view(), ({ x }) => x === 5)).toEqual(["mercy"]);
});

it("keeps the marks in the save and knows none in an older one", () => {
  const game = createDepotGame("memo-save", { allowDevCommands: true });
  expect(game.execute({ type: "readMemo", actor: 1, topic: "map" }).ok).toBe(true);
  // A topic that has not been opened yet cannot be read.
  expect(game.execute({ type: "readMemo", actor: 1, topic: "psi" }).ok).toBe(true);
  expect(game.state.core.memo).toEqual({ map: "read" });
  const saved = encodeSave("memo", game.snapshot());
  const restored = decodeSave(saved, depotContent);
  expect(restored).toMatchObject({
    ok: true,
    value: { snapshot: { core: { memo: { map: "read" } } } },
  });
  expect(decodeSave(saved.replace('"map":"read"', '"map":"lost"'), depotContent).ok).toBe(false);
  expect(decodeSave(saved.replace('"map":"read"', ""), depotContent).ok).toBe(true);
  game.execute({ type: "dev.memo", actor: 1, open: true });
  expect(game.state.core.memo).toMatchObject({ map: "read", psi: "opened" });
  game.execute({ type: "dev.memo", actor: 1, open: false });
  expect(game.state.core.memo).toBeUndefined();
});
