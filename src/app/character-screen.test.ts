import { expect, it } from "vitest";
import { depot, depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { decodeSave } from "../sim/save/codec";
import saved54 from "../sim/save/examples/v54.json?raw";
import { buildStart } from "../sim/world/build-location";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createPerksSheet } from "../ui/screens/perks-sheet";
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

it("shows every perk under its attribute, open ones with a full diamond", () => {
  const { term, stack, run } = setup();
  run({ type: "dev.setStat", actor: 1, attribute: "strength", value: 11 });
  stack.handle({ type: "openCharacter" });
  stack.handle({ type: "showPerks" });
  const sheet = term.toText();
  expect(sheet).toMatch(/СИЛА 11 .*ЛОВКОСТЬ 7 .*ИНТЕЛЛЕКТ 5/u);
  for (const open of ["Тяжёлая рука", "Твёрдый хват", "Быстрые руки"]) {
    expect(sheet).toContain(`◆ ${open}`);
  }
  for (const closed of ["Плечом", "Навскидку", "Намётанный глаз", "Холодный расчёт"]) {
    expect(sheet).toContain(`◇ ${closed}`);
  }
  expect(sheet).toContain("от 18");
  expect(sheet).toContain("Перезарядка вдвое");
  expect(term.toText()).toMatchSnapshot();
});

it("keeps the sheets under one clip: tongues, Tab both ways, the mouse and their own keys", () => {
  const { term, stack } = setup();
  stack.handle({ type: "openCharacter" });
  const order = ["ХАРАКТЕРИСТИКИ", "◇ Навскидку", "ЧТО СЕЙЧАС", "КТО ВАС ЗНАЕТ", "ДОРОГА"];
  const here = () => order.findIndex((mark) => term.toText().includes(mark));
  const go = (back?: true) => {
    stack.handle({ type: "switchPanel", ...(back && { back }) });
    return here();
  };
  expect(term.toText()).not.toContain("форма");
  expect(here()).toBe(0);
  expect([go(), go(), go(), go(), go()]).toEqual([1, 2, 3, 4, 0]);
  expect([go(true), go(true)]).toEqual([4, 3]);
  const row = term.toText().split("\n")[1]!;
  stack.handle({ type: "pointer", kind: "click", cell: { x: row.indexOf("ПЕРКИ"), y: 1 } });
  expect(here()).toBe(1);
  // A key opens its sheet and puts it back.
  stack.handle({ type: "showStatistics" });
  expect(here()).toBe(4);
  stack.handle({ type: "showStatistics" });
  expect(here()).toBe(0);
  stack.handle({ type: "showWounds" });
  expect(here()).toBe(2);
  stack.handle({ type: "cancel" });
  expect(here()).toBe(-1);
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
  expect(term.toText()).toContain("КУРЬЕР");
  expect(term.toText()).not.toMatch(/ЛИЧНОЕ ДЕЛО|Позывной|Занятие/u);
  expect(term.toText()).toMatch(/Сытость\s+━+\s+Сыт\s/u);
  expect(term.toText()).toMatch(/Бодрость\s+━+\s+Не устал/u);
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

it("shows equipped items and turns the sheets of effects with their duration and description", () => {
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
  expect(term.toText()).toContain(" Отравление ");
  expect(term.toText()).toMatchSnapshot("effects in short");
  stack.handle({ type: "showWounds" });
  expect(term.toText()).toMatch(/Отравление +ещё 4 с/u);
  expect(term.toText()).toContain("Здоровье −1 в секунду");
  expect(term.toText()).toContain("Потом усталость: скорость −30");
  // The totals tell what remains when everything is added up.
  expect(term.toText()).toMatch(/Попадание +\+20 %/u);
  expect(term.toText()).toMatch(/Скорость +\+90/u);
  run({ type: "dev.effect", actor: 1, effectId: "effect.analgesic" });
  for (const zone of ["arm", "leg"]) {
    run({ type: "dev.wound", actor: 1, target: 1, zone, severity: "light" });
  }
  const top = term.toText();
  expect(top).toMatch(/1 из 2 +Дальше →/u);
  expect(top).toContain("Травмы не мешают");
  expect(top).not.toContain("Травма ноги");
  stack.handle({ type: "scrollText", delta: 1 });
  expect(term.toText()).toMatch(/Травма ноги +заживает, ещё 2 ч/u);
  expect(term.toText()).toContain("Сейчас не чувствуется");
  const second = term.toText();
  expect(second).toContain("2 из 2");
  expect(second).not.toContain("Дальше →");
  // The totals stay on every sheet, and the wheel does not turn paper.
  expect(second).toContain("ИТОГО СЕЙЧАС");
  stack.handle({ type: "pointer", kind: "wheel", cell: { x: 30, y: 19 }, delta: -1 });
  expect(term.toText()).toBe(second);
  // Esc brings the first sheet back, and only from there closes the clipboard.
  stack.handle({ type: "cancel" });
  expect(term.toText()).toBe(top);
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toBe(second);
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toBe(top);
});

it("shows who knows the Courier, how they look at them and what for", () => {
  const show = (game: Game) => {
    const text = createTranslator("ru", ruMessages, ruLexicon);
    const term = new MemoryTerminal(80, 25);
    const stack = new ScreenStack(term, (draw) => draw());
    stack.push(createWorldScreen(stack, game, depotContent, text));
    stack.handle({ type: "openCharacter" });
    stack.handle({ type: "showStatistics" });
    stack.handle({ type: "switchPanel", back: true });
    return { term, stack };
  };
  expect(show(setup().game).term.toText()).toContain("Пока никто. Так даже тише.");
  const saved = decodeSave(saved54, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { term, stack } = show(loadGame(saved.value.snapshot, depotContent));
  expect(term.toText()).toContain("ПОСЕЛЕНЦЫ · знакомый");
  expect(term.toText()).toMatch(/20\.07 +вы попросили, а не взяли/u);
  expect(term.toText()).not.toContain("Артель");
  expect(term.toText()).toMatchSnapshot();
  stack.handle({ type: "move", direction: "south" });
  expect(term.toText()).toContain("БАНДИТЫ · враг");
  expect(term.toText()).not.toContain("ЗА ЧТО");
});

it("has words for every group in every relation it can have", () => {
  const text = createTranslator("ru", ruMessages, ruLexicon);
  for (const faction of Object.keys(depotContent.factionNames)) {
    const statuses =
      faction === "faction.bandits"
        ? ["enemy"]
        : ["friend", "known", "stranger", "unwelcome", "enemy"];
    for (const key of ["kind", "about", ...statuses.map((status) => `means.${status}`)]) {
      expect(text.has(`${faction}.${key}`), `${faction}.${key}`).toBe(true);
    }
  }
  for (const { nameKey } of depotContent.perks) {
    expect(text.has(`${nameKey}.about`), nameKey).toBe(true);
  }
});

it("puts perks of many attributes on one ruler, picked by the arrows and by the mouse", () => {
  const text = createTranslator("ru", ruMessages, ruLexicon);
  const { game } = setup();
  const hero = game.state.location.entities[1]!;
  // The game has no perks of the fourth attribute yet, so one is lent to it.
  const perks = [
    ...depotContent.perks,
    { ...depotContent.perks[0]!, attribute: "attention" as const },
  ];
  const sheet = createPerksSheet({ ...depotContent, perks }, text);
  expect(sheet.ruled).toBe(true);
  expect(createPerksSheet(depotContent, text).ruled).toBe(false);
  const term = new MemoryTerminal(76, 20);
  const see = () => {
    term.clear();
    sheet.render(term, { x: 0, y: 0, width: 76, height: 20 }, hero);
    term.flush();
    return term.toText();
  };
  for (const { nameKey } of depotContent.perks) {
    expect(see()).toContain(text.t(nameKey));
  }
  const foot = () => see().split("\n").slice(-4).join("\n");
  expect(foot()).toContain("Тяжёлая рука");
  sheet.onAction({ type: "move", direction: "east" });
  expect(foot()).toContain("Твёрдый хват");
  sheet.onAction({ type: "move", direction: "south" });
  expect(foot()).toContain("ловкость");
  const rows = see().split("\n");
  const y = rows.findIndex((row) => row.includes("Холодный расчёт"));
  sheet.onAction({
    type: "pointer",
    kind: "click",
    cell: { x: rows[y]!.indexOf("Холодный расчёт") + 1, y },
  });
  expect(foot()).toContain("Холодный расчёт");
  expect(foot()).toContain("интеллект");
});
