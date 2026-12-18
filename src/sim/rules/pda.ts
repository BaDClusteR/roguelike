import type { Rng } from "../core/rng";
import type { PdaWear } from "../world/traces";

export const PDA_FUNCTION_KEYS = 4;

// Percent chances. The key chance is rolled for every function key that is still in place.
export interface PdaWearOdds {
  readonly blood: number;
  readonly crack: number;
  readonly key: number;
}

export const pdaWearOdds = {
  // Left in a locker, on a desk or with remains.
  stored: { blood: 0, crack: 8, key: 5 },
  // Lost on the run: the display takes the hit and keys pop out.
  dropped: { blood: 0, crack: 50, key: 30 },
  // Still carried by somebody.
  carried: { blood: 0, crack: 4, key: 3 },
  // The carrier has just been wounded.
  wounded: { blood: 20, crack: 8, key: 0 },
} as const satisfies Record<string, PdaWearOdds>;

// A device beside a body, on a stained floor.
export const PDA_BLOOD_BY_BODY = 60;

function lostCount(mask: number): number {
  let count = 0;
  for (let key = 0; key < PDA_FUNCTION_KEYS; key += 1) {
    count += (mask >> key) & 1;
  }
  return count;
}

// Damage only accumulates. Every lost key halves the chance for the keys that remain,
// so one fall rarely strips the whole row.
export function wearPda(rng: Rng, odds: PdaWearOdds, wear: PdaWear = {}): PdaWear | undefined {
  const blood = wear.blood === true || rng.chance(odds.blood);
  const crack = wear.crack === true || rng.chance(odds.crack);
  let lostKeys = wear.lostKeys ?? 0;
  if (odds.key > 0) {
    const order = rng.shuffle(Array.from({ length: PDA_FUNCTION_KEYS }, (_, key) => key));
    for (const key of order) {
      const chance = Math.floor(odds.key / 2 ** lostCount(lostKeys));
      if (!(lostKeys & (1 << key)) && rng.chance(chance)) {
        lostKeys |= 1 << key;
      }
    }
  }
  if (!blood && !crack && !lostKeys) {
    return undefined;
  }
  return { ...(blood && { blood }), ...(crack && { crack }), ...(lostKeys && { lostKeys }) };
}
