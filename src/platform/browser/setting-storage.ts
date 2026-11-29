import type { SettingStorage } from "../../ui/font-settings";

const fontSizeKey = "rl.fontSize";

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
