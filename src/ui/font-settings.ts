export const FONT_SIZE = { min: 8, max: 32, initial: 16 } as const;

export interface SettingStorage {
  readFontSize(): number | undefined;
  writeFontSize(size: number): void;
}

export interface FontSettings {
  readonly size: number;
  change(delta: -1 | 1): void;
}

export function createFontSettings(
  storage: SettingStorage,
  apply: (size: number) => void,
): FontSettings {
  const saved = storage.readFontSize();
  let size =
    saved !== undefined &&
    Number.isInteger(saved) &&
    saved >= FONT_SIZE.min &&
    saved <= FONT_SIZE.max
      ? saved
      : FONT_SIZE.initial;

  apply(size);
  return {
    get size() {
      return size;
    },
    change(delta) {
      const next = Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, size + delta));
      if (next === size) {
        return;
      }
      size = next;
      apply(size);
      storage.writeFontSize(size);
    },
  };
}
