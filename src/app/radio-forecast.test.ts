import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { TICKS_PER_MINUTE } from "../sim/core/time";
import { weatherForecast } from "../sim/rules/radio";
import { minuteOfDay } from "../sim/world/schedule";
import { weatherAt, weatherRegion } from "../sim/world/weather";
import type { WeatherKind } from "../sim/world/weather";
import { MemoryTerminal } from "../ui/memory-terminal";
import { forecastWords, stationWords } from "../ui/radio-words";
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
  expect(words).toBe(
    `…говорит метеослужба. Прогноз на сутки. ${forecastWords(text, parts)} Следующий выпуск через час…`,
  );
  expect(words).not.toContain("{");
});

const order = ["morning", "day", "evening", "night"] as const;

function forecast(kinds: readonly WeatherKind[], first = 0, strong = false) {
  return forecastWords(
    text,
    kinds.map((kind, index) => ({ part: order[(first + index) % 4]!, kind, strong })),
  );
}

it.each([
  [
    ["overcast", "overcast", "overcast", "overcast"],
    "Утром дождя не будет. Днём сохранится сухая погода, и к вечеру она не поменяется. Ночью по-прежнему без дождя.",
  ],
  [
    ["overcast", "overcast", "rain", "rain"],
    "Утром дождя не будет, и днём останется сухо. Вечером ожидается дождь, и ночью он не прекратится.",
  ],
  [
    ["rain", "storm", "rain", "overcast"],
    "Утром ожидается дождь. Днём дождь перейдёт в грозу. Вечером снова пойдёт дождь. Ночью дождь прекратится.",
  ],
  [
    ["fog", "fog", "fog", "overcast"],
    "Утром ожидается туман. Днём туман сохранится, и к вечеру он не поредеет. Ночью туман рассеется, дождя не будет.",
  ],
] as const)("tells %j as one speech", (kinds, words) => {
  expect(forecast(kinds)).toBe(words);
});

it("calls the next morning tomorrow, and names the strength where the weather begins", () => {
  expect(forecast(["rain", "rain", "rain", "rain"], 2, true)).toBe(
    "Вечером ожидается сильный дождь. Ночью дождь продолжится, и к завтрашнему утру он не утихнет. Днём по-прежнему будет лить.",
  );
  expect(forecast(["overcast", "storm", "storm", "rain"], 2)).toBe(
    "Вечером дождя не будет. Ночью ожидается гроза, и завтра утром она не утихнет. Днём гроза уйдёт, но дождь останется.",
  );
});

it("has words for every sky and never speaks of a clear one", () => {
  const kinds = ["overcast", "rain", "fog", "storm", "clear"] as const;
  for (let code = 0; code < 5 ** 4; code += 1) {
    const sky = [1, 5, 25, 125].map((place) => kinds[Math.floor(code / place) % 5]!);
    const words = forecast(sky, code % 4);
    expect(words).toMatch(/^\p{Lu}[^{}]+\.$/u);
    expect(words).not.toMatch(/radio\.|ясно|безоблачн|туч|\.\.| {2}/u);
  }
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
