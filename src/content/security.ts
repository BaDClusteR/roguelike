import { TICKS_PER_SECOND } from "../sim/core/time";
import type { ContentRegistry } from "../sim/templates";
import { guideCodes } from "./guide";

export const labCodeKey = "basement.serverCode";
/** The storeroom under the first hall of the old warehouse: an example of two notes about one code. */
export const depotClosetCodeKey = "depot.closetCode";
export const warehouseGateTag = "settlement.warehouse";
export const readerProgram = "program.relayReader";

export const doorCodes = {
  [labCodeKey]: { length: 4 },
  [depotClosetCodeKey]: { length: 4 },
  ...guideCodes,
} as const satisfies ContentRegistry["doorCodes"];

/** Three errors in a row, and the lock calls for the guard for a few seconds and stops listening. */
export const keypadLockout = {
  failures: 3,
  ticks: 15 * TICKS_PER_SECOND,
  alarm: 6 * TICKS_PER_SECOND,
} as const satisfies ContentRegistry["keypadLockout"];

export const hackLevels = {
  1: {
    alarm: 24,
    techniqueStep: 2,
    techniqueAlarm: 2,
    noise: { turn: 1, shot: 3, guess: 6 },
    ticks: {
      turn: TICKS_PER_SECOND / 2,
      shot: TICKS_PER_SECOND,
      guess: 2 * TICKS_PER_SECOND,
    },
    lockoutTicks: 30 * TICKS_PER_SECOND,
  },
} as const satisfies ContentRegistry["hackLevels"];

export const hackPrograms = [
  {
    id: "read",
    nameKey: "hack.program.read",
    if: { type: "flag", key: readerProgram, equals: true },
    uses: 1,
    effect: "align",
  },
  {
    id: "filter",
    nameKey: "hack.program.filter",
    if: { type: "flag", key: readerProgram, equals: true },
    uses: 1,
    effect: "wash",
  },
  {
    id: "buffer",
    nameKey: "hack.program.buffer",
    if: { type: "questStatus", quest: "quest.technician", status: "done" },
    uses: 1,
    effect: "warm",
  },
] as const satisfies ContentRegistry["hackPrograms"];
