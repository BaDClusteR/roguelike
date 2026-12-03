import { describe, expect, it } from "vitest";
import { coldLightTheme, dustAndAmberTheme, hearthTheme } from "./theme";

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const srgb = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const [red = 0, green = 0, blue = 0] = channels;
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ];
}

describe.each([
  ["cold light", coldLightTheme],
  ["hearth", hearthTheme],
])("%s", (_name, theme) => {
  it.each(["background", "panel"] as const)(
    "preserves the designed text contrast on %s",
    (surface) => {
      expect(Object.values(theme).every((value) => /^#[0-9a-f]{6}$/u.test(value))).toBe(true);
      const background = luminance(theme[surface]);
      expect((luminance(theme.text) + 0.05) / (background + 0.05)).toBeGreaterThanOrEqual(7);
      expect((luminance(theme.dim) + 0.05) / (background + 0.05)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

it("keeps powered and psionic colors identical in warm rooms", () => {
  for (const role of [
    "tech",
    "techDim",
    "techBg",
    "lit",
    "glow",
    "psi",
    "psiDim",
    "psiGlow",
    "background",
  ] as const) {
    expect(hearthTheme[role]).toBe(coldLightTheme[role]);
  }
});

it("warms the world while keeping it short of the full amber palette", () => {
  for (const role of ["wall", "floor", "memory"] as const) {
    const [coldRed, , coldBlue] = channels(coldLightTheme[role]);
    const [red, , blue] = channels(hearthTheme[role]);
    const [amberRed, , amberBlue] = channels(dustAndAmberTheme[role]);
    expect(coldRed).toBeLessThan(coldBlue);
    expect(red).toBeGreaterThan(blue);
    expect(red - blue).toBeLessThan(amberRed - amberBlue);
  }
  expect(luminance(hearthTheme.memory)).toBeLessThanOrEqual(luminance(coldLightTheme.memory));
});

it("uses the chosen 40% shift toward amber for interface colors", () => {
  for (const role of [
    "panel",
    "selection",
    "text",
    "dim",
    "faint",
    "danger",
    "warn",
    "ok",
  ] as const) {
    const cold = channels(coldLightTheme[role]);
    const amber = channels(dustAndAmberTheme[role]);
    expect(channels(hearthTheme[role])).toEqual(
      cold.map((value, index) => Math.round(value + (amber[index]! - value) * 0.4)),
    );
  }
});
