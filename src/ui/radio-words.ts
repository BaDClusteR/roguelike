import type { Translator } from "../i18n";
import type { Game } from "../sim/game";
import { weatherForecast } from "../sim/rules/radio";
import type { RadioBand, RadioStation } from "../sim/rules/radio";
import type { ContentRegistry } from "../sim/templates";

/** What a station says now: fixed words, or a forecast read from the sky that is to come. */
export function stationWords(
  text: Translator,
  content: ContentRegistry,
  game: Pick<Game, "state">,
  station: RadioStation,
): string {
  if (!station.forecast) {
    return text.t(station.textKey);
  }
  let previous: string | undefined;
  const parts = weatherForecast(content, game.state).map(({ part, kind, strong }) => {
    const key =
      strong && kind !== "clear" ? `radio.forecast.strong.${kind}` : `radio.forecast.kind.${kind}`;
    const name = text.t(`radio.forecast.part.${part}`);
    const sentence =
      key === previous ? text.t("radio.forecast.same", { part: name }) : `${name} ${text.t(key)}`;
    previous = key;
    return sentence;
  });
  return text.t(station.textKey, { parts: parts.join(" ") });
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
