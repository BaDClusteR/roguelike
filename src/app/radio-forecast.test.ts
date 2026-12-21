import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { TICKS_PER_MINUTE } from "../sim/core/time";
import { weatherForecast } from "../sim/rules/radio";
import { minuteOfDay } from "../sim/world/schedule";
import { weatherAt, weatherRegion } from "../sim/world/weather";
import { MemoryTerminal } from "../ui/memory-terminal";
import { stationWords } from "../ui/radio-words";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);

it("reads the four coming parts of the day, as the sky will really be", () => {
  const game = createDepotGame("forecast", { allowDevCommands: true });
  expect(game.execute({ type: "dev.setTime", actor: 1, minute: 3 * 60 }).ok).toBe(true);
  const parts = weatherForecast(depotContent, game.state);
  expect(parts.map(({ part }) => part)).toEqual(["morning", "day", "evening", "night"]);
  const rules = depotContent.weather!;
  const { core, location } = game.state;
  const minute = minuteOfDay(depotContent, core.time);
  parts.forEach(({ kind }, index) => {
    const middle = core.time + (6 * 60 * (index + 1) + 3 * 60 - minute) * TICKS_PER_MINUTE;
    const region = weatherRegion(rules, core, location);
    expect(kind).toBe(weatherAt(core.meta.worldSeed, middle, region, rules).kind);
  });
  const station = depotContent.radio.stations.find(({ id }) => id === "radio.forecast")!;
  const words = stationWords(text, depotContent, game, station);
  expect(words).toMatch(
    /^…говорит метеослужба\. Прогноз на сутки\. Утром .+ Днём .+ Вечером .+ Ночью .+ Следующий выпуск через час…$/u,
  );
  expect(words).not.toContain("{");
});

it("writes the caught stations in the journal, a name only for the ones heard clear", () => {
  const game = createDepotGame("journal-radio", { allowDevCommands: true });
  game.execute({ type: "dev.give", actor: 1, templateId: "item.radio", count: 1 });
  const item = game.state.location.entities[1]!.inventory!.items.at(-1)!.id;
  game.execute({ type: "dev.setTime", actor: 1, minute: 9 * 60 });
  const at = (name: string) =>
    depotContent.radio.stations.find(({ id }) => id === `radio.${name}`)!.at;
  game.execute({ type: "tuneRadio", actor: 1, item, band: "long", step: at("weather") });
  game.execute({ type: "tuneRadio", actor: 1, item, band: "ultra", step: at("convoy") + 3 });
  const term = new MemoryTerminal(100, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openJournal" });
  for (let tab = 0; tab < 6 && !term.toText().includes("Что ловит приёмник"); tab += 1) {
    stack.handle({ type: "switchPanel" });
  }
  const screen = term.toText();
  expect(screen).toContain("РАДИО");
  expect(screen).toContain("ДВ 234 кГц");
  expect(screen).toContain("метеостанция");
  expect(screen).toContain("УКВ 71,30 МГц");
  expect(screen).toContain("???");
  expect(screen).toContain("что-то есть, не разобрать");
  expect(screen).toMatchSnapshot();
});
