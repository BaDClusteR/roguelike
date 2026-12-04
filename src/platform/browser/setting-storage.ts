import type { SettingStorage } from "../../ui/font-settings";

const fontSizeKey = "rl.fontSize";
const weatherKey = "rl.weatherAnimation";

export function readWeatherAnimation(): boolean {
  try {
    return window.localStorage.getItem(weatherKey) !== "off";
  } catch {
    return true;
  }
}

export function saveWeatherAnimation(enabled: boolean): void {
  try {
    window.localStorage.setItem(weatherKey, enabled ? "on" : "off");
  } catch {
    // The in-memory preference continues to work when storage is unavailable.
  }
}

export const browserSettingStorage: SettingStorage = {
  readFontSize() {
    try {
      const saved = window.localStorage.getItem(fontSizeKey);
      return saved === null ? undefined : Number(saved);
    } catch {
      return undefined;
    }
  },
  writeFontSize(size) {
    try {
      window.localStorage.setItem(fontSizeKey, String(size));
    } catch {
      // The in-memory preference continues to work when storage is unavailable.
    }
  },
};
