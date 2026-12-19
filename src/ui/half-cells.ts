import { grain } from "./grain";
import type { ColorId, Terminal, Tint } from "./terminal";

const UPPER = 3;
const LOWER = 12;
// Whole steps keep slow changes from repainting the terminal every frame.
const STEPS = 48;

interface Layer {
  readonly color: ColorId;
  readonly opacity: number;
}

export const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
export const smoothStep = (part: number) => part * part * (3 - 2 * part);
/** How far a value has gone from one bound to another. */
export const rise = (value: number, from: number, to: number) =>
  clamp01((value - from) / (to - from));

/** Smooth noise from 0 to 1 over a grid of whole points. */
export function smoothNoise(seed: number, x: number, y: number): number {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const u = smoothStep(x - left);
  const v = smoothStep(y - top);
  const upper = grain(seed, left, top) * (1 - u) + grain(seed, left + 1, top) * u;
  const lower = grain(seed, left, top + 1) * (1 - u) + grain(seed, left + 1, top + 1) * u;
  return upper * (1 - v) + lower * v;
}

/**
 * A picture of square dots, two to a cell. Colors are mixed by laying one role over another, so
 * a picture needs no colors of its own for every shade. Words are put over it afterwards.
 */
export class HalfCells {
  private readonly dots: (Layer[] | undefined)[];
  readonly height: number;

  constructor(
    readonly width: number,
    readonly rows: number,
  ) {
    this.height = rows * 2;
    this.dots = new Array(width * this.height);
  }

  /** Paints a dot: an opaque color replaces it, a thin one lies over what is there. */
  dot(x: number, y: number, color: ColorId, opacity = 1): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) {
      return;
    }
    const value = Math.round(opacity * STEPS) / STEPS;
    const index = y * this.width + x;
    if (value >= 1) {
      this.dots[index] = [{ color, opacity: 1 }];
    } else if (value > 0) {
      (this.dots[index] ??= []).push({ color, opacity: value });
    }
  }

  /** A dot of several colors by their shares. The shares need not make up one. */
  mix(x: number, y: number, parts: readonly (readonly [color: ColorId, share: number])[]): void {
    let total = 0;
    for (const [color, share] of parts) {
      if (share > 0.02) {
        total += share;
        this.dot(x, y, color, share / total);
      }
    }
  }

  /** Every letter of a drawing is a dot of its own color. */
  picture(
    x: number,
    y: number,
    rows: readonly string[],
    tones: Readonly<Record<string, ColorId>>,
    opacity = 1,
  ): void {
    rows.forEach((row, dy) =>
      [...row].forEach((letter, dx) => {
        const color = tones[letter];
        if (color) {
          this.dot(x + dx, y + dy, color, opacity);
        }
      }),
    );
  }

  draw(term: Terminal, left = 0, top = 0): void {
    for (let y = 0; y < this.rows; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const upper = this.dots[2 * y * this.width + x];
        const lower = this.dots[(2 * y + 1) * this.width + x];
        const cell = { x: left + x, y: top + y, width: 1, height: 1 };
        if (!upper && !lower) {
          continue;
        }
        const layers: Tint[] = [];
        const add = (list: readonly Layer[], quarters: number, skip = 0) => {
          for (const { color, opacity } of list.slice(skip)) {
            layers.push({ color, opacity, backgroundOnly: true, quarters });
          }
        };
        // A dot that hides what was below the picture lets the cell start from its color.
        const solid = upper?.[0]?.opacity === 1 && lower?.[0]?.opacity === 1;
        if (solid) {
          const base = upper[0]!.color;
          term.put(cell.x, cell.y, " ", "text", base);
          const same =
            upper.length === lower.length &&
            upper.every(
              (layer, i) => layer.color === lower[i]!.color && layer.opacity === lower[i]!.opacity,
            );
          if (same) {
            for (const { color, opacity } of upper.slice(1)) {
              layers.push({ color, opacity, backgroundOnly: true });
            }
          } else {
            add(upper, UPPER, 1);
            add(lower, LOWER, lower[0]!.color === base ? 1 : 0);
          }
        } else {
          add(upper ?? [], UPPER);
          add(lower ?? [], LOWER);
        }
        if (layers.length) {
          term.tint(cell, layers);
        }
      }
    }
  }
}
