import type { Translator } from "../../i18n";
import type { FontSettings } from "../font-settings";
import { FONT_SIZE } from "../font-settings";
import type { MenuItem } from "../widgets/menu-list";

export interface WeatherAnimationSetting {
  readonly enabled: boolean;
  toggle(): void;
}

// The settings are the same in the main menu and in the pause menu.
export function settingItems(
  text: Translator,
  font: FontSettings,
  weather: WeatherAnimationSetting | undefined,
  back: () => void,
): MenuItem[] {
  const toggle = () => weather?.toggle();
  return [
    {
      label: text.t("ui.settings.fontSize"),
      value: `${font.size > FONT_SIZE.min ? "◄" : " "} ${font.size} ${font.size < FONT_SIZE.max ? "►" : " "}`,
      activate: () => font.change(1),
      turn: (delta) => font.change(delta),
    },
    ...(weather
      ? [
          {
            label: text.t("ui.settings.weatherAnimation"),
            value: `◄ ${text.t(weather.enabled ? "ui.pause.on" : "ui.pause.off")} ►`,
            activate: toggle,
            turn: toggle,
          },
        ]
      : []),
    { label: text.t("ui.back"), activate: back },
  ];
}
