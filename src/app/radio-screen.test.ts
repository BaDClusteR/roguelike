import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { MemoryTerminal } from "../ui/memory-terminal";
import type { RunClock } from "../ui/clock";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);
const actor = 1;

function open(options: { width?: number; location?: string; clock?: RunClock } = {}) {
  const game = createDepotGame("air", { allowDevCommands: true });
  game.execute({ type: "dev.give", actor, templateId: "item.radio", count: 1 });
  if (options.location) {
    game.execute({ type: "dev.goto", actor, location: options.location });
  }
  const term = new MemoryTerminal(options.width ?? 80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text, { runClock: options.clock }));
  stack.handle({ type: "openInventory" });
  const { items } = game.state.location.entities[actor]!.inventory!;
  for (let tries = 0; tries < items.length && !term.toText().includes("включить"); tries += 1) {
    stack.handle({ type: "move", direction: "south" });
  }
  stack.handle({ type: "confirm" });
  const turn = (direction: "west" | "east" | "north" | "south", times = 1) => {
    for (let count = 0; count < times; count += 1) {
      stack.handle({ type: "move", direction });
    }
  };
  const see = () => {
    stack.requestRender();
    return term.toText();
  };
  /** Whether the receiver has caught a station here and noted it. The dial itself stays clean. */
  const marks = () => see().split("отмечено:").length - 1;
  return { game, stack, term, turn, see, marks };
}

it("finds a station by the arrows, marks it and keeps the place", () => {
  const { game, stack, turn, see, marks } = open();
  expect(see()).toContain("ЗАТОН-204");
  expect(see()).toMatchSnapshot("between stations");
  expect(marks()).toBe(0);
  const start = game.state.core.radio?.step;
  expect(start).toBeUndefined();
  const { at } = content.radio.stations.find(({ id }) => id === "radio.weather")!;
  for (let tries = 0; tries < 200 && !marks(); tries += 1) {
    turn("west");
  }
  if (!marks()) {
    for (let tries = 0; tries < 200 && !marks(); tries += 1) {
      turn("east");
    }
  }
  expect(marks()).toBe(1);
  expect(see()).not.toContain("▲");
  expect(Math.abs(game.state.core.radio!.step - at)).toBeLessThan(3);
  expect(see()).toMatchSnapshot("weather");
  const { time } = game.state.core;
  const place = game.state.core.radio;
  stack.handle({ type: "cancel" });
  expect(see()).not.toContain("ЗАТОН-204");
  expect(game.state.core.radio).toEqual(place);
  expect(game.state.core.time).toBe(time);
});

it("keeps the pointer in its place when the band changes, by keys and by the mouse", () => {
  const { game, stack, term, turn, see } = open();
  const pointer = () => {
    see();
    return Array.from({ length: term.cols }, (_, x) => x).filter(
      (x) => term.cellAt(x, 3)?.bg === "dialPointer" || term.cellAt(x, 3)?.fg === "dialPointer",
    );
  };
  const before = pointer();
  turn("south");
  expect(pointer()).toEqual(before);
  turn("south", 5);
  expect(pointer()).toEqual(before);
  const rows = see().split("\n");
  const y = rows.findIndex((row) => /ДВ.*КВ.*УКВ/u.test(row));
  stack.handle({
    type: "pointer",
    kind: "click",
    cell: { x: rows[y]!.indexOf("ДВ"), y },
  });
  expect(pointer()).toEqual(before);
  stack.handle({ type: "cancel" });
  expect(game.state.core.radio?.band).toBe("long");
  expect(see()).not.toContain("ЗАТОН-204");
});

it("spins faster while an arrow is held, and writes a station down only after a while", () => {
  let paint: ((ms: number | undefined) => void) | undefined;
  const { game, stack, turn } = open({
    clock: (frame) => {
      paint = frame;
      return () => {
        paint = undefined;
      };
    },
  });
  paint!(0);
  let now = 0;
  const pass = (ms: number) => {
    const end = now + ms;
    while (now < end) {
      now += 50;
      paint!(now);
    }
  };
  pass(1300);
  const step = () => game.state.core.radio!.step;
  const from = step();
  turn("east");
  // The step itself is at once; the world learns of it after some listening.
  pass(600);
  expect(step()).toBe(from);
  pass(900);
  expect(step()).toBe(from + 1);
  stack.setArrow("east", true);
  pass(1000);
  stack.setArrow("east", false);
  pass(1300);
  expect(step()).toBeGreaterThan(from + 8);
  stack.handle({ type: "cancel" });
  expect(paint).toBeUndefined();
});

it("tells why nothing is heard under the ground", () => {
  const { turn, see } = open({ location: "location.research.1" });
  expect(see()).toContain("Под землёй слышно плохо.");
  turn("south", 2);
  expect(see()).toContain("Сюда эти волны не доходят.");
});
