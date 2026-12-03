import { TICKS_PER_SECOND } from "../sim/core/time";
import type { ContentRegistry } from "../sim/templates";

export const labCodeKey = "basement.serverCode";
export const warehouseGateTag = "settlement.warehouse";
export const readerProgram = "program.relayReader";

export const doorCodes = {
  [labCodeKey]: { length: 4 },
} as const satisfies ContentRegistry["doorCodes"];

export const hackLevels = {
  1: {
    alphabet: "012345",
    length: 4,
    baseAttempts: 5,
    intelligenceStep: 2,
    attemptTicks: 2 * TICKS_PER_SECOND,
    lockoutTicks: 30 * TICKS_PER_SECOND,
  },
} as const satisfies ContentRegistry["hackLevels"];

export const hackPrograms = [
  {
    id: "read",
    nameKey: "hack.program.read",
    if: { type: "flag", key: readerProgram, equals: true },
    uses: 1,
    effect: { type: "reveal" },
  },
  {
    id: "filter",
    nameKey: "hack.program.filter",
    if: { type: "flag", key: readerProgram, equals: true },
    uses: 1,
    effect: { type: "exclude", count: 1 },
  },
  {
    id: "buffer",
    nameKey: "hack.program.buffer",
    if: { type: "questStatus", quest: "quest.technician", status: "done" },
    uses: 1,
    effect: { type: "attempts", amount: 2 },
  },
] as const satisfies ContentRegistry["hackPrograms"];
