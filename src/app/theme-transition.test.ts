import { expect, it } from "vitest";
import { roomPaletteAt } from "../content/rooms/palettes";
import { coldLightTheme, dustAndAmberTheme } from "../ui/theme";
import type { Theme } from "../ui/theme";
import { createThemeTransition } from "./theme-transition";

function setup(reduced = false) {
  let now = 0;
  const frames: ((time: number) => void)[] = [];
  const colors: Theme[] = [];
  const change = createThemeTransition(
    coldLightTheme,
    {
      now: () => now,
      frame: (draw) => {
        frames.push(draw);
      },
      reducedMotion: () => reduced,
    },
    (theme) => {
      colors.push(theme);
    },
  );
  function advance(time: number): void {
    now = time;
    for (const frame of frames.splice(0)) {
      frame(time);
    }
  }
  return { change, advance, colors, frames };
}

it("matches the room interior and leaves the adjacent corridor on the default palette", () => {
  expect(roomPaletteAt("location.depot", { x: 18, y: 30 })).toBeUndefined();
  expect(roomPaletteAt("location.depot", { x: 18, y: 31 })).toBe("amber");
  expect(roomPaletteAt("location.depot", { x: 31, y: 48 })).toBe("amber");
  expect(roomPaletteAt("location.depot", { x: 32, y: 48 })).toBeUndefined();
  expect(roomPaletteAt("location.elsewhere", { x: 18, y: 31 })).toBeUndefined();
});

it("eases in gently and completes after 20 real-time seconds", () => {
  const { change, advance, colors, frames } = setup();
  change(dustAndAmberTheme);
  advance(1_000);
  expect(colors.at(-1)?.background).toBe(coldLightTheme.background);
  advance(10_000);
  expect(colors.at(-1)?.panel).toBe("#141717");
  advance(20_000);
  expect(colors.at(-1)).toBe(dustAndAmberTheme);
  expect(frames).toHaveLength(0);
});

it("reverses seamlessly when crossing the room boundary again during a fade", () => {
  const { change, advance, colors } = setup();
  change(dustAndAmberTheme);
  advance(10_000);
  const halfway = colors.at(-1);
  change(coldLightTheme);
  advance(10_000);
  expect(colors.at(-1)).toBe(halfway);
  advance(30_000);
  expect(colors.at(-1)).toBe(coldLightTheme);
});

it("shows the final palette immediately with reduced motion", () => {
  const { change, colors, frames } = setup(true);
  change(dustAndAmberTheme);
  expect(colors).toEqual([dustAndAmberTheme]);
  expect(frames).toHaveLength(0);
});
