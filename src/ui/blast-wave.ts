import type { Point } from "../sim/core/geometry";
import { grain } from "./grain";
import type { CellPosition, ColorId, Terminal } from "./terminal";
import { contains } from "./widgets/box";
import type { Rect } from "./widgets/box";

/** Rings that still burn behind the front when the last one is reached. */
const TAIL = 3.6;
/** The light of a blast goes much further than its fire. */
const GLARE = 3;
const MAX_GLARE = 26;

export interface BlastWave {
  readonly center: Point;
  readonly rings: readonly (readonly Point[])[];
  /** From 0 to 1, the whole life of the fire. */
  readonly progress: number;
  /** A grenade: a white flash, then iron and dust instead of a wall of fire. */
  readonly look?: "shrapnel";
}

/** Number of the ring the front has come to. The rest of the time the fire goes out. */
export function waveFront(rings: number, progress: number): number {
  return progress * (rings + TAIL);
}

/** The flash is at its brightest at once and dies down with the fire, trembling a little. */
export function blastLight({ center, rings, progress, look }: BlastWave) {
  const flicker = 1 - 0.14 * grain(center.x + center.y, Math.floor(progress * 26), 5);
  // A grenade lights the place up for a blink only.
  const fade = look === "shrapnel" ? Math.max(0, 1 - progress * 3.2) ** 2 : (1 - progress) ** 1.4;
  const power = Math.min(1, 0.6 + progress * 12) * fade * flicker;
  const intensity = Math.round(100 * power);
  return intensity > 0
    ? {
        point: center,
        // The reach is the same all the time: only the light itself gets weaker.
        radius: Math.min(MAX_GLARE, rings.length * GLARE + 4),
        intensity,
      }
    : undefined;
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
  wave: BlastWave,
  sees: { readonly lit: (point: Point) => boolean; readonly open: (point: Point) => boolean },
  opacity: number,
): void {
  const { center, rings, progress } = wave;
  const cellOf = ({ x, y }: Point): CellPosition => ({
    x: area.x + x - origin.x,
    y: area.y + y - origin.y,
  });
  if (wave.look === "shrapnel") {
    drawShrapnel(term, area, cellOf, wave, sees, opacity);
    return;
  }
  const front = waveFront(rings.length, progress);
  const beat = Math.floor(progress * 26);
  const seed = center.x * 31 + center.y * 57;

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

const SPARKS = ["·", "'", "`", ",", "˙"] as const;

/**
 * A grenade: the white flash of the charge for a moment, a ring of gray dust running out with
 * glints of iron ahead of it, and the dust settling down behind.
 */
function drawShrapnel(
  term: Terminal,
  area: Rect,
  cellOf: (point: Point) => CellPosition,
  { center, rings, progress }: BlastWave,
  sees: { readonly lit: (point: Point) => boolean; readonly open: (point: Point) => boolean },
  opacity: number,
): void {
  // The splinters outrun the dust: the front goes the whole way in the first third of the time.
  const front = Math.min(1, progress * 3) * (rings.length - 1 + 0.8);
  const beat = Math.floor(progress * 30);
  const seed = center.x * 53 + center.y * 29;
  rings.forEach((ring, distance) => {
    for (const point of ring) {
      const cell = cellOf(point);
      if (!contains(area, cell)) {
        continue;
      }
      const behind = front - distance + (grain(seed, point.x, point.y) - 0.5) * 0.6;
      if (behind < 0) {
        continue;
      }
      const flicker = grain(seed + beat, point.x, point.y);
      if (distance <= 1 && progress < 0.12 && sees.open(point)) {
        const ch = distance ? (flicker > 0.5 ? "*" : "✶") : "✶";
        term.put(cell.x, cell.y, ch, "hero", "fireLight", opacity);
        continue;
      }
      const dust = Math.max(0, 1 - progress * 1.15) * (distance ? 1 : 0.6);
      if (!sees.lit(point) && !sees.open(point)) {
        continue;
      }
      term.tint({ ...cell, width: 1, height: 1 }, [
        { color: "smoke", opacity: 0.55 * dust * opacity },
      ]);
      // Splinters glint right at the front, a few of them a little behind it.
      const glint = behind < 0.9 ? 0.55 : behind < 1.8 ? 0.85 : 1.1;
      if (sees.open(point) && flicker > glint && progress < 0.55) {
        const spark = SPARKS[Math.floor(flicker * 97) % SPARKS.length]!;
        term.put(cell.x, cell.y, spark, behind < 0.9 ? "hero" : "fireLight", undefined, opacity);
      } else if (sees.open(point) && behind < 0.7 && progress < 0.4) {
        term.put(cell.x, cell.y, flicker > 0.5 ? "░" : "▒", "smoke", undefined, opacity * 0.8);
      }
    }
  });
}
