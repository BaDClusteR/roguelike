import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { createGame } from "../sim/game";
import type { Game } from "../sim/game";
import { asciiStart } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const text = createTranslator("ru", ruMessages, ruLexicon);
const start = () =>
  asciiStart([".......", ".@.....", "......."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });

function run(game: Game, command: Command) {
  expect(game.execute(command)).toMatchObject({ ok: true });
}

it("reports walking and quest outcomes with the elapsed simulation time", () => {
  const game = createGame({
    start: start(),
    content: depotContent,
    seed: "statistics",
    allowDevCommands: true,
  });
  run(game, { type: "move", actor: 1, direction: "east" });
  run(game, { type: "wait", actor: 1 });
  run(game, { type: "dev.teleport", actor: 1, to: { x: 5, y: 1 } });
  for (const [quest, status] of [
    ["quest.delivery", "done"],
    ["quest.technician", "failed"],
  ] as const) {
    run(game, { type: "dev.quest", actor: 1, effect: { type: "startQuest", quest } });
    run(game, { type: "dev.quest", actor: 1, effect: { type: "finishQuest", quest, status } });
  }
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openCharacter" });
  stack.handle({ type: "showStatistics" });
  expect(term.toText()).toContain("Пройдено шагов: 1");
  expect(term.toText()).toContain("Игровое время: 0 ч 0 мин 2 с");
  expect(term.toText()).toContain("Задания: выполнено 1 · провалено 1");
});

it.each([
  ["item.rocketLauncher", "item.rocket", "Ракета"],
  ["item.pistol", "object.explosiveBarrel", "Взрывоопасная бочка"],
] as const)("remembers the lethal explosive when firing %s", (weapon, explosive, label) => {
  const fixture = start();
  const hero = fixture.location.entities[1]!;
  hero.health = { hp: 1 };
  hero.inventory = { items: [{ id: 10, templateId: weapon, count: 1, loaded: 1 }] };
  hero.equipment = { hand: 10 };
  const target = { x: 2, y: 1 };
  if (explosive === "object.explosiveBarrel") {
    fixture.location.entities[2] = {
      id: 2,
      position: target,
      object: explosive,
      health: { hp: 1 },
    };
  }
  const game = createGame({ start: fixture, content: depotContent, seed: "statistics-blast" });
  run(game, { type: "fire", actor: 1, target });
  expect(game.state.core.statistics).toMatchObject({
    damageTaken: 1,
    damageDealt: 0,
    death: { kind: "blast", explosive, weapon },
  });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  expect(
    term
      .toText()
      .split("\n")
      .find((line) => line.includes("Причина смерти:")),
  ).toContain(label);
});
