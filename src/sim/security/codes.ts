import type { LocationId } from "../core/ids";
import { isScriptKey } from "../script/types";
import type { CoreState, LocationState } from "../state/state";
import type { DeepReadonly } from "../state/readonly";
import type { ContentRegistry } from "../templates";
import type { DialogLine } from "../dialog/types";
import { facilityRoomAt } from "../world/facility";
import type { CodeLock } from "./types";

/** A door code the hero has come across. The digits themselves are in the flags of the game. */
export interface FoundCode {
  readonly location: LocationId;
  readonly at: number;
  /** The name of the room behind the lock, once the hero knows which lock it is. */
  readonly place?: string;
}

/** What became of a code lock: opened with its code, or taken off with the door. */
export type SpentLock = "opened" | "broken";

export function isSpentLock(value: unknown): value is SpentLock {
  return value === "opened" || value === "broken";
}

export function isFoundCode(value: unknown): value is FoundCode {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { location, at, place } = value as Partial<Record<keyof FoundCode, unknown>>;
  return (
    isScriptKey(location) &&
    Number.isSafeInteger(at) &&
    (at as number) >= 0 &&
    (place === undefined || isScriptKey(place))
  );
}

/** The name written over the lock: its own one, the room it closes, or that there is no name. */
export function lockPlace(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  cell: number,
  lock: CodeLock,
): string | undefined {
  if (lock.titleKey) {
    return lock.titleKey;
  }
  const signed = facilityRoomAt(location, cell, true);
  const room =
    signed && signed.role !== "empty"
      ? signed
      : location.facility?.rooms.find(
          ({ role, doors }) => role !== "empty" && doors.includes(cell),
        );
  return (room && content.roomRoles?.[room.role]?.nameKey) ?? content.namelessLockKey;
}

export function noteCodes(
  core: CoreState,
  location: LocationId,
  params: DeepReadonly<DialogLine["params"]>,
): void {
  for (const param of Object.values(params ?? {})) {
    if (param.kind !== "code") {
      continue;
    }
    const codes = (core.codes ??= {});
    const known = codes[param.key];
    if (!known) {
      codes[param.key] = { location, at: core.time, ...(param.place && { place: param.place }) };
    } else if (param.place && !known.place) {
      codes[param.key] = { ...known, place: param.place };
    }
  }
}

export function spendLock(core: CoreState, lock: CodeLock | undefined, how: SpentLock): void {
  if (lock && !core.spentLocks?.[lock.codeKey]) {
    (core.spentLocks ??= {})[lock.codeKey] = how;
  }
}
