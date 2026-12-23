import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createGame } from "../sim/game";
import type { QuestState, QuestTemplate } from "../sim/quests/types";
import type { ContentRegistry } from "../sim/templates";
import { asciiStart } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createJournalScreen } from "../ui/screens/journal-screen";
import type { AnimatePage } from "../ui/screens/journal-screen";
import { ScreenStack } from "../ui/screens/screen-stack";

const number = (index: number) => String(index + 1).padStart(2, "0");

/** A book with many quests. The third one has neither a giver nor a place. */
function open(count: number, animate?: AnimatePage, size: readonly [number, number] = [110, 36]) {
  const names: Record<string, string> = { "quest.t3.words": "пока только имя" };
  const templates: Record<string, QuestTemplate> = {};
  const quests: Record<string, QuestState> = {};
  for (let index = 0; index < count; index += 1) {
    const id = `quest.t${index + 1}`;
    names[`${id}.name`] = `Дело ${number(index)}`;
    names[`${id}.start`] = `Запись ${number(index)}.`;
    templates[id] = {
      ...depotContent.quests["quest.delivery"],
      nameKey: `${id}.name`,
      source: index === 2 ? { words: "quest.t3.words" } : { place: "location.depot.name" },
    };
    quests[id] = {
      status: "active",
      stage: "parcel",
      startedAt: 0,
      entries: [{ textKey: `${id}.start`, at: 0 }],
      read: 1,
    };
  }
  const content: ContentRegistry = {
    ...depotContent,
    quests: { ...depotContent.quests, ...templates },
  };
  const start = asciiStart(["@."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const game = createGame({ start, content: depotContent, seed: "book" });
  Object.assign(game.state.core, { quests });
  const text = createTranslator("ru", { ...ruMessages, ...names }, ruLexicon);
  const term = new MemoryTerminal(...size);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createJournalScreen(stack, game, content, text, animate));
  const find = (words: string) => {
    const rows = term.toText().split("\n");
    const y = rows.findIndex((row) => row.includes(words));
    return y < 0 ? undefined : { x: rows[y]!.indexOf(words), y };
  };
  const chosen = () => /→ (Дело \d+)/u.exec(term.toText())?.[1];
  const move = (direction: "north" | "south" | "west" | "east") =>
    stack.handle({ type: "move", direction });
  return { term, stack, find, chosen, move };
}

it("moves to the same line of the other page and turns the leaf only from the edge", () => {
  const { chosen, move, find } = open(20);
  move("south");
  expect(chosen()).toBe("Дело 02");
  const left = find("Дело 02")!;
  move("west");
  expect(chosen()).toBe("Дело 02");
  move("east");
  const right = find(chosen()!)!;
  expect(right.x).toBeGreaterThan(left.x + 30);
  expect(Math.abs(right.y - left.y)).toBeLessThanOrEqual(2);
  move("east");
  expect(find("Дело 02")).toBeUndefined();
  expect(find(chosen()!)!.x).toBe(left.x);
  move("west");
  expect(find(chosen()!)!.x).toBe(right.x);
  move("west");
  expect(chosen()).toBe("Дело 02");
});

it("opens a topic on a spread of its own and comes back to the same line", () => {
  const { term, stack, chosen, move } = open(20);
  move("south");
  move("south");
  expect(term.toText()).toContain("пока только имя");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Запись 03.");
  expect(term.toText()).toContain("пока только имя");
  expect(term.toText()).not.toContain("Дело 02");
  move("south");
  expect(term.toText()).toContain("Запись 04.");
  stack.handle({ type: "cancel" });
  expect(chosen()).toBe("Дело 04");
  stack.handle({ type: "cancel" });
  expect(term.toText()).not.toContain("ДНЕВНИК");
});

it("follows the mouse over the contents and opens what is clicked", () => {
  const { term, stack, chosen, find } = open(6);
  const cell = find("Дело 05")!;
  stack.handle({ type: "pointer", kind: "move", cell });
  expect(chosen()).toBe("Дело 05");
  const line = term.cellAt(cell.x, cell.y)?.layers?.some(({ color }) => color === "bookRed");
  expect(line).toBe(true);
  stack.handle({ type: "pointer", kind: "click", cell });
  expect(term.toText()).toContain("Запись 05.");
});

it("leafs through a pile and back, and a new key does not wait for the end", () => {
  const plays: { duration: number; paint: (progress: number | undefined) => void }[] = [];
  let stopped = 0;
  const { term, stack, chosen, move } = open(6, (duration, paint) => {
    plays.push({ duration, paint });
    return () => {
      stopped += 1;
    };
  });
  move("south");
  // Nothing turns while the choice stays on the spread.
  expect(plays).toHaveLength(0);
  stack.handle({ type: "confirm" });
  expect(plays).toHaveLength(1);
  plays[0]!.paint(0.5);
  expect(term.toText()).toContain("~~");
  stack.handle({ type: "cancel" });
  expect(stopped).toBe(1);
  expect(plays[1]!.duration).toBe(plays[0]!.duration);
  plays[1]!.paint(undefined);
  expect(term.toText()).not.toContain("~~");
  expect(chosen()).toBe("Дело 02");
});

it("fits the smallest window", () => {
  const { term, stack, move, chosen } = open(20, undefined, [50, 14]);
  for (let step = 0; step < 25; step += 1) {
    move("south");
    expect(chosen()).toBeDefined();
  }
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Запись");
});
