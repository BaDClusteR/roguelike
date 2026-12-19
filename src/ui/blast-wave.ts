import { distanceSquared } from "../sim/core/geometry";
import type { Point } from "../sim/core/geometry";
import { grain } from "./grain";
import type { CellPosition, ColorId, Terminal } from "./terminal";
import { contains } from "./widgets/box";
import type { Rect } from "./widgets/box";

/** Rings that still burn behind the front when the last one is reached. */
const TAIL = 3.6;
/** How far past the blast its light falls on the walls. */
const GLARE = 7;

export interface BlastWave {
  readonly center: Point;
  readonly rings: readonly (readonly Point[])[];
  /** From 0 to 1, the whole life of the fire. */
  readonly progress: number;
}

/** Number of the ring the front has come to. The rest of the time the fire goes out. */
export function waveFront(rings: number, progress: number): number {
  return progress * (rings + TAIL);
}

interface Heat {
  readonly until: number;
  readonly glyphs: string;
  readonly fg: ColorId;
  readonly bg: ColorId;
}

// White at the front, then yellow, orange and red.
const heats: readonly Heat[] = [
  { until: 0.55, glyphs: "█▓▓", fg: "hero", bg: "fireLight" },
  { until: 1.15, glyphs: "▓▒▓*", fg: "fireLight", bg: "routeOrange" },
  { until: 1.9, glyphs: "▒░▒≈", fg: "routeOrange", bg: "routeEmber" },
  { until: 2.6, glyphs: "░▒:", fg: "routeEmber", bg: "fireGlow" },
];

/**
 * A wall of fire runs from the center and cools down behind its front. Every cell is drawn by the
 * time since the front has passed it, with some noise, so the edge is ragged and the fire boils.
 */
export function drawBlastWave(
  term: Terminal,
  area: Rect,
  origin: Point,
  { center, rings, progress }: BlastWave,
  sees: { readonly lit: (point: Point) => boolean; readonly open: (point: Point) => boolean },
  opacity: number,
): void {
  const cellOf = ({ x, y }: Point): CellPosition => ({
    x: area.x + x - origin.x,
    y: area.y + y - origin.y,
  });
  const front = waveFront(rings.length, progress);
  const beat = Math.floor(progress * 26);
  const seed = center.x * 31 + center.y * 57;

  // The flash lights the place around for a moment.
  const glare = Math.max(0, 1 - progress * 1.7) ** 2;
  const reach = rings.length + GLARE;
  if (glare > 0.02) {
    for (let y = center.y - reach; y <= center.y + reach; y += 1) {
      for (let x = center.x - reach; x <= center.x + reach; x += 1) {
        const point = { x, y };
        const cell = cellOf(point);
        const distance = Math.sqrt(distanceSquared(point, center));
        if (distance < reach && contains(area, cell) && sees.lit(point)) {
          term.tint({ ...cell, width: 1, height: 1 }, [
            {
              color: "fireLight",
              opacity: 0.5 * glare * (1 - distance / reach) * opacity,
              backgroundOnly: true,
            },
          ]);
        }
      }
    }
  }

  rings.forEach((ring, distance) => {
    for (const point of ring) {
      const cell = cellOf(point);
      if (!contains(area, cell)) {
        continue;
      }
      // The center has no ragged edge: it flares up at once.
      const ragged = distance ? (grain(seed, point.x, point.y) - 0.5) * 0.9 : 0;
      const age = front - distance + ragged;
      if (age < 0) {
        continue;
      }
      const flicker = grain(seed + beat, point.x, point.y);
      const heat = heats.find(({ until }) => age + (flicker - 0.5) * 0.5 < until);
      if (heat) {
        if (sees.open(point)) {
          const glyphs = [...heat.glyphs];
          const ch = glyphs[Math.floor(flicker * glyphs.length) % glyphs.length]!;
          term.put(cell.x, cell.y, ch, heat.fg, heat.bg, opacity * (0.82 + 0.18 * flicker));
        }
        continue;
      }
      if (!sees.lit(point)) {
        continue;
      }
      // Behind the fire the place is seen again through smoke, and embers fall.
      const left = Math.max(0, 1 - (age - 2.6) / 2.4);
      term.tint({ ...cell, width: 1, height: 1 }, [
        { color: flicker > 0.5 ? "fireGlow" : "smoke", opacity: 0.5 * left * opacity },
      ]);
      if (left > 0 && grain(seed + 3, point.x * 7 + Math.floor(beat / 3), point.y) > 0.8) {
        term.put(cell.x, cell.y, flicker > 0.5 ? "·" : "˙", "fireLight", undefined, opacity * left);
      }
    }
  });
}
