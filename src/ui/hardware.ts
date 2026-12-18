import { grain } from "./grain";
import type { BloodDot } from "./screens/blood-dots";
import { stream } from "./screens/blood-dots";
import type { ColorId, Terminal, Tint } from "./terminal";
import type { Rect } from "./widgets/box";

/*
 * Painted metal. Everything lies under the glyphs as tints of half a cell, so letters stay readable
 * on rust, and the text of a screen does not depend on its wear.
 */

const UPPER = 3;
const LOWER = 12;
const CACHE_LIMIT = 24;

type Skip = (x: number, y: number) => boolean;

interface SurfaceCell {
  readonly x: number;
  readonly y: number;
  readonly tints: readonly Tint[];
}

function halfTint(color: ColorId, opacity: number, lower: boolean): Tint {
  return { color, opacity, backgroundOnly: true, quarters: lower ? LOWER : UPPER };
}

function ease(part: number): number {
  return part * part * (3 - 2 * part);
}

function smooth(seed: number, x: number, y: number): number {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const u = ease(x - left);
  const v = ease(y - top);
  const upper = grain(seed, left, top) * (1 - u) + grain(seed, left + 1, top) * u;
  const lower = grain(seed, left, top + 1) * (1 - u) + grain(seed, left + 1, top + 1) * u;
  return upper * (1 - v) + lower * v;
}

/*
 * Two sizes of smooth noise give the patches, and the distance to the edge decides how far they
 * spread: water gets in at seams and corners. Below some patches a streak runs down and fades.
 */
function rustCells(seed: string, width: number, height: number, amount: number): SurfaceCell[] {
  const unit = stream(seed, "rust");
  const base = Math.floor(unit() * 0x1_0000_0000);
  const rows = height * 2;
  const cells = new Map<number, Tint[]>();
  const level = (x: number, y: number) => {
    const edge = Math.min(x, width - 1 - x, y * 1.4, (rows - 1 - y) * 1.1);
    const patch = smooth(base, x / 8, y / 6) * 0.65 + smooth(base + 7, x / 2.6, y / 2.2) * 0.35;
    return patch + Math.max(0, 0.34 - edge * 0.06) - (1 - amount) * 0.5;
  };
  const paint = (x: number, y: number, color: ColorId, opacity: number) => {
    const key = Math.floor(y / 2) * width + x;
    const tints = cells.get(key) ?? [];
    tints.push(halfTint(color, Math.round(opacity * 50) / 50, y % 2 !== 0));
    cells.set(key, tints);
  };
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = level(x, y);
      const speck = grain(base + 3, x, y);
      if (value > 0.72) {
        paint(x, y, speck > 0.86 ? "rustPit" : speck > 0.62 ? "rustFlake" : "rustBody", 0.82);
      } else if (value > 0.6) {
        paint(x, y, "rustBody", 0.35 + speck * 0.3);
      } else if (value > 0.52 && speck > 0.35) {
        paint(x, y, "rustStain", 0.4);
      }
    }
  }
  const streaks = Math.round(width * 0.22 * amount);
  for (let index = 0; index < streaks; index += 1) {
    const x = 1 + Math.floor(unit() * (width - 2));
    const from = Math.floor(unit() * rows * 0.6);
    const length = 3 + Math.floor(unit() * 9);
    if (level(x, from) >= 0.56) {
      for (let step = 0; step < length && from + step < rows - 1; step += 1) {
        paint(x, from + step, "rustStain", 0.6 * (1 - step / length));
      }
    }
  }
  return [...cells].map(([key, tints]) => ({
    x: key % width,
    y: Math.floor(key / width),
    tints,
  }));
}

const rustCache = new Map<string, SurfaceCell[]>();

export function drawRust(
  term: Terminal,
  { x, y, width, height }: Rect,
  seed: string,
  amount: number,
  skip?: Skip,
  /** Under the letters: the rust creeps onto a plate, the words stay on top. */
  under = false,
): void {
  if (width < 1 || height < 1) {
    return;
  }
  const key = `${seed}/${width}x${height}/${amount}`;
  let cells = rustCache.get(key);
  if (!cells) {
    cells = rustCells(seed, width, height, amount);
    if (rustCache.size >= CACHE_LIMIT) {
      rustCache.clear();
    }
    rustCache.set(key, cells);
  }
  for (const cell of cells) {
    if (!skip?.(x + cell.x, y + cell.y)) {
      term.tint(
        { x: x + cell.x, y: y + cell.y, width: 1, height: 1 },
        under ? cell.tints.map((tint) => ({ ...tint, backgroundOnly: true })) : cell.tints,
      );
    }
  }
}

/** A sheet of metal: light falls on its upper edge, the lower one is in shadow. */
export function drawSheetEdges(
  term: Terminal,
  { x, y, width, height }: Rect,
  { light, dark }: { light: ColorId; dark: ColorId },
): void {
  term.tint({ x, y, width, height: 1 }, [halfTint(light, 0.8, false)]);
  term.tint({ x, y: y + height - 1, width, height: 1 }, [halfTint(dark, 1, true)]);
}

/** Old blood under the letters. The dots count half cells from the top of the screen. */
export function drawStains(
  term: Terminal,
  dots: Iterable<BloodDot>,
  strength: (x: number, y: number) => number,
): void {
  for (const { x, y, thick } of dots) {
    const row = Math.floor(y / 2);
    const part = x >= 0 && x < term.cols && row >= 0 && row < term.rows ? strength(x, row) : 0;
    if (part > 0) {
      const opacity = (thick === 2 ? 0.88 : 0.55) * part;
      term.tint({ x, y: row, width: 1, height: 1 }, [
        halfTint("pdaBlood", opacity, Math.abs(y % 2) === 1),
      ]);
    }
  }
}
