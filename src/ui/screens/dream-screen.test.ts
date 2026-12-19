import { expect, it } from "vitest";
import { createTranslator } from "../../i18n";
import type { RunClock } from "../clock";
import { MemoryTerminal } from "../memory-terminal";
import { createDreamScreen } from "./dream-screen";
import { ScreenStack } from "./screen-stack";

const text = createTranslator("ru", {
  "ui.dream.asleep": "Вы засыпаете.",
  "ui.dream.next": "Пробел — дальше",
  "ui.dream.awake": "Вы проснулись.",
  "ui.dream.notes": "В блокноте:",
  "ui.dream.nothing": "Ничего.",
  "ui.dream.close": "Пробел — встать",
  cat: "Кошка убегает от меня.",
  someone: "Кто-то убегает от меня.",
  door: "Дверь настоящая.",
  note: "кошка",
});
const dream = {
  palette: "warm",
  lines: [{ text: "cat", under: "someone", note: "note" }, { text: "door" }],
} as const;

function open(run?: RunClock) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push({ onAction() {}, render: (term) => term.put(0, 0, "@", "hero") });
  stack.push(createDreamScreen(stack, text, dream, run));
  const shown = () => {
    stack.requestRender();
    // Stars show through the gaps between the words.
    return term.toText().replace(/[·+]/gu, " ");
  };
  return { stack, shown };
}

it("melts a phrase left alone, waits for a key and leaves notes in the morning", () => {
  let paint: Parameters<RunClock>[0] = () => {};
  let running = true;
  const { stack, shown } = open((frame) => {
    paint = frame;
    return () => {
      running = false;
    };
  });
  let now = 0;
  const pass = (ms: number) => {
    for (const end = now + ms; now < end; now += 60) {
      paint(now);
    }
  };
  pass(1200);
  expect(shown()).toContain("Вы засыпаете.");
  pass(5000);
  expect(shown()).toContain("Кошка убегает от меня.");
  pass(7000);
  expect(shown()).toContain("Кто-то убегает от меня.");
  // Nothing goes on by itself, however long one looks.
  pass(60_000);
  expect(shown()).toContain("Кто-то убегает от меня.");
  stack.handle({ type: "confirm" });
  pass(5000);
  expect(shown()).toContain("Дверь настоящая.");
  stack.handle({ type: "confirm" });
  pass(12_000);
  expect(shown()).toContain("Вы проснулись.");
  expect(shown()).toContain("кошка");
  stack.handle({ type: "confirm" });
  expect(shown()).toContain("@");
  expect(running).toBe(false);
});

it("turns the phrases at once when motion is off", () => {
  const { stack, shown } = open();
  for (const phrase of ["Вы засыпаете.", "Кошка убегает", "Дверь настоящая.", "Вы проснулись."]) {
    expect(shown()).toContain(phrase);
    stack.handle({ type: "confirm" });
  }
  expect(shown()).toContain("@");
});
