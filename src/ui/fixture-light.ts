import type { Point } from "../sim/core/geometry";
import { lightTone } from "../sim/rules/light";
import type { CellPosition, ColorId, Terminal } from "./terminal";
import { contains } from "./widgets/box";
import type { Rect } from "./widgets/box";

export function fixtureLight(point: Point, kind: number, ceiling: boolean, phase?: number): number {
  if (kind === lightTone.warm && !ceiling && phase !== undefined) {
    const offset = ((Math.imul(point.x, 731) ^ Math.imul(point.y, 919)) >>> 0) % 997;
    const pulse = (phase + offset / 997) % 1;
    if ((pulse > 0.33 && pulse < 0.333) || (pulse > 0.335 && pulse < 0.337)) {
      return 0.18;
    }
  }
  return 1;
}

/** Small lights of a working machine: each one blinks in its own rhythm. */
export function machineBlink(point: Point, phase?: number): number {
  if (phase === undefined) {
    return 1;
  }
  const beat = Math.floor(phase * 60);
  const roll = (Math.imul(point.x + 7 * beat, 731) ^ Math.imul(point.y + 13 * beat, 919)) >>> 0;
  return roll % 5 === 0 ? 0.62 : roll % 5 === 1 ? 0.8 : 1;
}

export function campfireFlicker(point: Point, phase?: number): number {
  if (phase === undefined) {
    return 1;
  }
  const angle = phase * 2 * Math.PI;
  const offset = point.x * 2.13 + point.y * 0.63;
  return (
    0.91 +
    0.045 * Math.sin(31 * angle + offset) +
    0.032 * Math.sin(67 * angle + 2 * offset) +
    0.018 * Math.sin(103 * angle + offset)
  );
}

export function fluorescentStart(progress: number): number {
  return (progress >= 0.16 && progress < 0.26) ||
    (progress >= 0.54 && progress < 0.65) ||
    progress >= 0.74
    ? 1
    : 0;
}

/** A calling lock flashes in real time, whether the hero moves or not. */
export function alarmLit(phase?: number): boolean {
  return phase === undefined || Math.floor(phase * 64) % 2 === 0;
}

/** The picture of a turning machine at this moment. Neighbours turn out of step. */
export function fanFrame(frames: readonly string[], point: Point, phase: number): string {
  // The phase goes round in 24 seconds: six pictures a second.
  const step = Math.floor(phase * 24 * 6) + ((point.x * 5 + point.y * 3) % frames.length);
  return frames[step % frames.length]!;
}

/** A drop falls from the broken pipe, again and again. Without the phase it hangs halfway. */
export function drawDrip(
  term: Terminal,
  { x, y }: CellPosition,
  phase: number | undefined,
  opacity: number,
): void {
  const fall = phase === undefined ? 0.5 : (phase * 24 * 1.1) % 1;
  term.overlayGlyph(x, y, "•", "regionWater", opacity * (1 - 0.55 * fall), {
    scale: 0.42 - 0.12 * fall,
    dx: 0.04,
    dy: 0.02 + 0.4 * fall * fall,
  });
}

/** Which of the pictures a working thing shows now: about three a second. */
export function pictureFrame<T>(frames: readonly T[], phase: number | undefined): T {
  return frames[phase === undefined ? 0 : Math.floor(phase * 24 * 3) % frames.length]!;
}

/**
 * A voice in the dark: the sign pulses, and the cells around it take its color. When the place is off
 * the screen, the sign stays at the edge on that side.
 */
export function drawCry(
  term: Terminal,
  area: Rect,
  cell: CellPosition,
  tone: ColorId,
  phase: number | undefined,
  opacity: number,
): void {
  const x = Math.max(area.x, Math.min(area.x + area.width - 1, cell.x));
  const y = Math.max(area.y, Math.min(area.y + area.height - 1, cell.y));
  const beat = phase === undefined ? 1 : 0.5 + 0.5 * Math.cos(phase * 24 * 1.4 * 2 * Math.PI);
  term.put(x, y, "?", tone, "background", opacity * (0.65 + 0.35 * beat));
  if (tone === "dim") {
    return;
  }
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const halo = { x: x + dx, y: y + dy, width: 1, height: 1 };
      if (contains(area, halo)) {
        const near = 1 - Math.hypot(dx / 2, dy) / 2;
        term.tint(halo, [
          { color: tone, opacity: 0.42 * near * beat * opacity, backgroundOnly: true },
        ]);
      }
    }
  }
}
