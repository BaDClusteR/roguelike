import type { Point } from "../core/geometry";
import { cellPoint } from "../core/grid";
import { TICKS_PER_SECOND } from "../core/time";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { Door } from "../world/world";
import type { ContentRegistry } from "../templates";

/** A calling lock beeps once a second. */
export const ALARM_BEEP = TICKS_PER_SECOND;

/** When a lock that was guessed at started and stops calling. */
export function alarmSpan(
  content: ContentRegistry,
  door: DeepReadonly<Door>,
): { readonly from: number; readonly to: number } | undefined {
  const lockout = door.codeLock && (door.codeLock.lockout ?? content.keypadLockout);
  const ticks = content.keypadLockout?.alarm;
  if (!lockout || !ticks || door.codeLockedUntil === undefined) {
    return;
  }
  const from = door.codeLockedUntil - lockout.ticks;
  return { from, to: from + Math.min(ticks, lockout.ticks) };
}

/** Locks that call at this moment: each of them is a red light. */
export function ringingLocks(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  at: number,
): Point[] {
  return Object.entries(location.doors ?? {}).flatMap(([cell, door]) => {
    const span = alarmSpan(content, door);
    return span && span.from <= at && at < span.to ? [cellPoint(Number(cell), location.width)] : [];
  });
}

/** Beeps after the first one, which is the alarm itself, that fall into (after, upTo]. */
export function alarmBeeps(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  after: number,
  upTo: number,
): { readonly position: Point; readonly at: number }[] {
  return Object.entries(location.doors ?? {}).flatMap(([cell, door]) => {
    const span = alarmSpan(content, door);
    if (!span || upTo <= span.from || after >= span.to) {
      return [];
    }
    const position = cellPoint(Number(cell), location.width);
    const first = Math.max(1, Math.floor((after - span.from) / ALARM_BEEP) + 1);
    const beeps: { position: Point; at: number }[] = [];
    for (let at = span.from + first * ALARM_BEEP; at <= upTo && at < span.to; at += ALARM_BEEP) {
      beeps.push({ position, at });
    }
    return beeps;
  });
}
