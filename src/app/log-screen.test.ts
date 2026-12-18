import { expect, it } from "vitest";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { TICKS_PER_MINUTE } from "../sim/core/time";
import type { LogEntry } from "../sim/events/log";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createLogScreen } from "../ui/screens/log-screen";
import { ScreenStack } from "../ui/screens/screen-stack";

const text = createTranslator("ru", ruMessages, ruLexicon);
const DAY = 24 * 60 * TICKS_PER_MINUTE;
const depot = "location.depot.name";
const ship = "location.ship.name";

const entries: LogEntry[] = [
  { key: "command.blockedTile", params: {}, at: 0, place: depot },
  { key: "command.noItem", params: {}, at: 100, place: depot, kind: "find" },
  { key: "log.keypadAlarm", params: {}, at: 200, place: ship, kind: "alert" },
  { key: "command.blockedTile", params: {}, at: DAY, place: ship },
];

function open(log = entries) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createLogScreen(stack, text, log));
  const rows = () => term.toText().split("\n");
  return { term, stack, rows, heads: () => rows().filter((row) => row.includes("────")) };
}

it("parts messages by places and, within one place, by days", () => {
  const { heads, term } = open();
  expect(heads()).toHaveLength(3);
  expect(heads()[0]).toContain(text.t(depot).toUpperCase());
  expect(heads()[1]).toContain(text.t(ship).toUpperCase());
  expect(heads()[2]).toContain(text.t(ship).toUpperCase());
  expect(heads()[1]).not.toBe(heads()[2]);
  expect(term.toText()).toMatchSnapshot();
});

it("filters messages by kind and goes back to all of them", () => {
  const { heads, stack, term } = open();
  stack.handle({ type: "selectNumber", number: 2 });
  expect(heads()).toHaveLength(1);
  expect(term.toText()).toContain("▲");
  stack.handle({ type: "selectNumber", number: 4 });
  expect(heads()).toHaveLength(0);
  stack.handle({ type: "selectNumber", number: 1 });
  expect(heads()).toHaveLength(3);
});
