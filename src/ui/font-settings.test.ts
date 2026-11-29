import { expect, it, vi } from "vitest";
import { createFontSettings, FONT_SIZE } from "./font-settings";

it("applies the stored size, persists updates and clamps changes at both limits", () => {
  const apply = vi.fn();
  const storage = { readFontSize: () => FONT_SIZE.max - 1, writeFontSize: vi.fn() };
  const settings = createFontSettings(storage, apply);
  expect(settings.size).toBe(FONT_SIZE.max - 1);
  expect(apply).toHaveBeenCalledExactlyOnceWith(settings.size);

  settings.change(1);
  settings.change(1);
  expect(settings.size).toBe(FONT_SIZE.max);
  expect(apply).toHaveBeenCalledTimes(2);
  expect(storage.writeFontSize).toHaveBeenCalledExactlyOnceWith(FONT_SIZE.max);

  const smallest = createFontSettings({ ...storage, readFontSize: () => FONT_SIZE.min }, apply);
  smallest.change(-1);
  expect(smallest.size).toBe(FONT_SIZE.min);
  expect(storage.writeFontSize).toHaveBeenCalledOnce();
});

it.each([undefined, NaN, 16.5, 0, 99])("uses the default for the stored value %s", (saved) => {
  const storage = { readFontSize: () => saved, writeFontSize: vi.fn() };
  const apply = vi.fn();
  const settings = createFontSettings(storage, apply);
  expect(settings.size).toBe(FONT_SIZE.initial);
  expect(apply).toHaveBeenCalledExactlyOnceWith(FONT_SIZE.initial);
  expect(storage.writeFontSize).not.toHaveBeenCalled();
});
