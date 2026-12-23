import { expect, it } from "vitest";
import { depot, depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { createGame } from "../sim/game";
import { buildStart } from "../sim/world/build-location";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

function setup() {
  const text = createTranslator("ru", ruMessages, ruLexicon);
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const game = createGame({
    content: depotContent,
    seed: "character-screen",
    start: buildStart({ ...depot, actors: [] }),
    allowDevCommands: true,
  });
  stack.push(createWorldScreen(stack, game, depotContent, text));
  function run(command: Command): void {
    expect(game.execute(command).ok).toBe(true);
    stack.requestRender();
  }
  return { game, term, stack, run };
}

it("lists unlocked perks and the nearest locked perk for each attribute", () => {
  const { term, stack, run } = setup();
  run({ type: "dev.setStat", actor: 1, attribute: "strength", value: 11 });
  stack.handle({ type: "openCharacter" });
  stack.handle({ type: "showPerks" });
  expect(term.toText()).toContain("✓ Тяжёлая рука");
  expect(term.toText()).toContain("✓ Твёрдый хват");
  expect(term.toText()).toContain("○ Плечом · нужно 18");
  expect(term.toText()).toContain("✓ Быстрые руки");
  expect(term.toText()).toContain("○ Намётанный глаз · нужно 7");
  expect(term.toText()).not.toContain("Холодный расчёт");
  expect(term.toText()).toMatchSnapshot();
});

it("keeps the sheets under one clip: tongues, Tab both ways, the mouse and their own keys", () => {
  const { term, stack } = setup();
  stack.handle({ type: "openCharacter" });
  const order = ["ХАРАКТЕРИСТИКИ", "○ Навскидку", "Голова", "Пройдено шагов"];
  const here = () => order.findIndex((mark) => term.toText().includes(mark));
  const go = (back?: true) => {
    stack.handle({ type: "switchPanel", ...(back && { back }) });
    return here();
  };
  expect(term.toText()).not.toContain("форма");
  expect(here()).toBe(0);
  expect([go(), go(), go(), go()]).toEqual([1, 2, 3, 0]);
  expect([go(true), go(true)]).toEqual([3, 2]);
  const row = term.toText().split("\n")[1]!;
  stack.handle({ type: "pointer", kind: "click", cell: { x: row.indexOf("ПЕРКИ"), y: 1 } });
  expect(here()).toBe(1);
  // A key opens its sheet and puts it back.
  stack.handle({ type: "showStatistics" });
  expect(here()).toBe(3);
  stack.handle({ type: "showStatistics" });
  expect(here()).toBe(0);
  stack.handle({ type: "showWounds" });
  stack.handle({ type: "cancel" });
  expect(term.toText()).not.toContain("ЛИЧНОЕ ДЕЛО");
});

it("does not turn the sheets while a point is being confirmed", () => {
  const { term, stack, run } = setup();
  run({ type: "dev.giveXp", actor: 1, amount: 50 });
  stack.handle({ type: "openCharacter" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "switchPanel" });
  stack.handle({ type: "showStatistics" });
  expect(term.toText()).toContain("Повысить «Сила»?");
});

it("opens the document with and without points and lets the player confirm or cancel investment", () => {
  const { game, term, stack, run } = setup();
  stack.handle({ type: "openCharacter" });
  expect(term.toText()).toContain("ЛИЧНОЕ ДЕЛО");
  expect(term.toText()).toMatch(/Сытость\s+Сыт\s/u);
  expect(term.toText()).toMatch(/Бодрость\s+Не устал/u);
  expect(term.toText()).toContain("Свободные очки  0");
  expect(term.toText()).toMatchSnapshot("without points");
  expect(term.toColorMap()).toMatchSnapshot("colors");
  stack.handle({ type: "cancel" });
  run({ type: "dev.giveXp", actor: 1, amount: 50 });
  expect(term.toText()).toContain("H · Очки +2");
  expect(term.toText()).toContain("Уровень 2");
  stack.handle({ type: "openCharacter" });
  expect(term.toText()).toMatchSnapshot("with points");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Повысить «Сила»?");
  stack.handle({ type: "cancel" });
  expect(term.toText()).not.toContain("Повысить «Сила»?");
  expect(game.state.location.entities[1]?.progression?.allocation).toEqual([]);
  stack.handle({ type: "confirm" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toMatch(/Сила +7/u);
  expect(term.toText()).toContain("34/34");
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Повысить «Техника»?");
  stack.handle({ type: "cancel" });
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Повысить «Внимание»?");
  stack.handle({ type: "cancel" });
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Повысить «Интеллект»?");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("20/24");
  expect(term.toText()).toContain("Свободные очки  0");
  expect(game.state.core.time).toBe(0);
  stack.handle({ type: "openCharacter" });
  expect(term.toText()).not.toContain("H · Очки");
  expect(term.toText()).toContain("34/34");
});

it("shows equipped items and scrolls through effects with their duration and description", () => {
  const { term, stack, run, game } = setup();
  run({ type: "dev.give", actor: 1, templateId: "item.jacket", count: 1 });
  const jacket = game.state.location.entities[1]?.inventory?.items[0];
  run({ type: "equip", actor: 1, item: jacket!.id, slot: "body" });
  for (const effectId of [
    "effect.poison",
    "effect.haste",
    "effect.fatigue",
    "effect.focus",
  ] as const) {
    run({ type: "dev.effect", actor: 1, effectId });
  }
  stack.handle({ type: "openCharacter" });
  expect(term.toText()).toContain("Куртка");
  expect(term.toText()).toContain("Отравление 4 с");
  expect(term.toText()).toContain("Отнимает здоровье раз в секунду.");
  expect(term.toText()).toMatchSnapshot("effects at top");
  for (let line = 0; line < 10; line += 1) {
    stack.handle({ type: "scrollText", delta: 1 });
  }
  expect(term.toText()).toContain("Сосредоточение 6 с");
  expect(term.toText()).toContain("Повышает шанс попадания.");
  expect(term.toText()).toMatchSnapshot("effects at bottom");
  const bottom = term.toText();
  stack.handle({ type: "pointer", kind: "wheel", cell: { x: 65, y: 19 }, delta: -1 });
  expect(term.toText()).not.toBe(bottom);
});
