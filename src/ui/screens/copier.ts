import { grain } from "../grain";
import { clamp01, smoothNoise } from "../half-cells";
import type { ColorId, Terminal, Tint } from "../terminal";
import { fill, type Rect } from "../widgets/box";
import { engrave } from "../widgets/text";

/*
 * The tester of passes: a portable computer that has been lying in a drawer for a century and a half.
 * Its plastic has gone yellow, there is dust in the corners, and somebody's fingers have left trails.
 */

const UPPER = 3;
const LOWER = 12;

/** Yellowed plastic with a light upper edge and a dark lower one. */
export function drawOldPlastic(term: Terminal, area: Rect, seed: number): void {
  const { x, y, width, height } = area;
  const dots = height * 2;
  fill(term, area, "copierBody");
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const layers: Tint[] = [];
      for (const [dot, quarters] of [
        [row * 2, UPPER],
        [row * 2 + 1, LOWER],
      ] as const) {
        const add = (color: ColorId, opacity: number) => {
          const value = Math.round(clamp01(opacity) * 20) / 20;
          if (value > 0) {
            layers.push({ color, opacity: value, backgroundOnly: true, quarters });
          }
        };
        if (dot === 0 || dot === dots - 1) {
          add(dot ? "copierDark" : "copierLight", 1);
          continue;
        }
        add("copierSun", (smoothNoise(seed, col / 22, dot / 14) - 0.3) * 0.55);
        const edge = Math.min(col, width - 1 - col, dot, dots - 1 - dot);
        const dust = smoothNoise(seed + 5, col / 5, dot / 4) * 0.5 + Math.max(0, 5 - edge) * 0.07;
        const trail = Math.abs(Math.sin(col / 9 + 1.3) * 5 + height * 0.9 - dot) < 2.4;
        const wiped = trail && smoothNoise(seed + 9, col / 12, 0) > 0.42;
        if (dust > 0.36 && !wiped) {
          add(
            "copierDust",
            Math.min(0.3, (dust - 0.36) * 1.1) * (0.5 + grain(seed + 2, col, dot) * 0.8),
          );
        }
        if (grain(seed + 3, col, dot) > 0.985) {
          add("copierDark", 0.35);
        }
      }
      if (layers.length) {
        term.tint({ x: x + col, y: row + y, width: 1, height: 1 }, layers);
      }
    }
  }
}

/** The case with its name and lamp, and a hole for the screen. Returns where the screen is. */
export function drawCopierCase(term: Terminal, area: Rect, title: string, lit: boolean): Rect {
  const { x, y, width, height } = area;
  drawOldPlastic(term, area, 2711);
  engrave(term, x + 3, y + 1, title, "copierDark", width - 8);
  term.letter(x + width - 4, y + 1, "●", lit ? "pdaGreen" : "copierDark");
  const glass = { x: x + 3, y: y + 2, width: width - 6, height: height - 5 };
  fill(term, { ...glass, x: glass.x - 1, width: glass.width + 2 }, "copierSeam");
  fill(term, glass, "techBg");
  return glass;
}

/** A key under the screen; its name is on the screen right above it. */
export function drawCopierKey(term: Terminal, x: number, y: number, main: boolean): Rect {
  const rect = { x, y, width: 7, height: 1 };
  fill(term, rect, main ? "copierKey" : "copierGrey");
  term.tint(rect, [
    {
      color: main ? "copierKeyLight" : "copierGreyLight",
      opacity: 1,
      backgroundOnly: true,
      quarters: UPPER,
    },
  ]);
  return rect;
}
