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
