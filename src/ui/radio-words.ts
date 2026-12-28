import type { Translator } from "../i18n";
import type { Game } from "../sim/game";
import { weatherForecast } from "../sim/rules/radio";
import type { ForecastPart, RadioBand, RadioStation } from "../sim/rules/radio";
import type { ContentRegistry } from "../sim/templates";

/**
 * Puts the parts of the day together the way a person would say it. Every stretch of the same weather
 * begins a sentence of its own, the parts after it only go on with it.
 */
export function forecastWords(text: Translator, parts: readonly ForecastPart[]): string {
  const kinds = parts.map(({ kind }) => (kind === "clear" ? "overcast" : kind));
  let words = "";
  let from = 0;
  while (from < parts.length) {
    const kind = kinds[from]!;
    const changed = kinds.findIndex((next, index) => index > from && next !== kind);
    const end = changed < 0 ? parts.length : changed;
    for (let index = from; index < end; index += 1) {
      const { part, strong } = parts[index]!;
      // The morning is today's only for those who listen at night.
      const when = part === "morning" && index > 0 ? "tomorrow" : part;
      const base = `radio.forecast.${kind}`;
      const passage = ["third", "fourth"][index - from - 2];
      const key =
        index > from
          ? `${base}.${passage ?? (end - from === 2 ? "pair" : "hold")}`
          : [
              kinds.indexOf(kind) < index && `${base}.again`,
              index > 0 && `${base}.after.${kinds[index - 1]!}`,
              strong && `${base}.strong`,
            ].find((candidate) => candidate && text.has(candidate)) || `${base}.start`;
      words += `${index === from && from > 0 ? ". " : ""}${text.t(key, {
        part: text.t(`radio.forecast.part.${when}`),
        toward: text.t(`radio.forecast.toward.${when}`),
      })}`;
    }
    from = end;
  }
  const spoken = words.replace(/(^|\. )(\p{Ll})/gu, (_, before: string, letter: string) => {
    return before + letter.toUpperCase();
  });
  return spoken && `${spoken}.`;
}

/** What a station says now: fixed words, or a forecast read from the sky that is to come. */
export function stationWords(
  text: Translator,
  content: ContentRegistry,
  game: Pick<Game, "state">,
  station: RadioStation,
): string {
  return station.forecast
    ? text.t(station.textKey, { parts: forecastWords(text, weatherForecast(content, game.state)) })
    : text.t(station.textKey);
}

/** Where a station stands on its scale, as written on a leaf: «234 кГц», «71,30 МГц». */
export function stationFrequency(
  text: Translator,
  band: RadioBand | undefined,
  station: RadioStation,
): string {
  if (!band) {
    return "";
  }
  const kilohertz = band.from + station.at * band.step;
  return kilohertz >= 1000
    ? `${(kilohertz / 1000).toFixed(2).replace(".", ",")} ${text.t("ui.radio.megahertz")}`
    : `${kilohertz} ${text.t("ui.radio.kilohertz")}`;
}
