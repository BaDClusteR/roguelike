import type { Point } from "../sim/core/geometry";
import { lightTone } from "../sim/rules/light";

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

/** The picture of a turning machine at this moment. Neighbours turn out of step. */
export function fanFrame(frames: readonly string[], point: Point, phase: number): string {
  // The phase goes round in 24 seconds: six pictures a second.
  const step = Math.floor(phase * 24 * 6) + ((point.x * 5 + point.y * 3) % frames.length);
  return frames[step % frames.length]!;
}
