import { expect, it } from "vitest";
import { coldLightTheme } from "./theme";

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const srgb = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const [red = 0, green = 0, blue = 0] = channels;
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

it.each(["background", "panel"] as const)(
  "preserves the designed text contrast on %s",
  (surface) => {
    expect(Object.values(coldLightTheme).every((value) => /^#[0-9a-f]{6}$/u.test(value))).toBe(
      true,
    );
    const background = luminance(coldLightTheme[surface]);
    expect((luminance(coldLightTheme.text) + 0.05) / (background + 0.05)).toBeGreaterThanOrEqual(7);
    expect((luminance(coldLightTheme.dim) + 0.05) / (background + 0.05)).toBeGreaterThanOrEqual(
      4.5,
    );
  },
);
