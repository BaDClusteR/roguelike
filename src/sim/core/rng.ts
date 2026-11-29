import { hashString } from "./hash";

export type RngState = [number, number, number, number];

const UINT32_RANGE = 0x100000000;

function seedWords(seed: string): RngState {
  const words: RngState = [
    hashString(`0:${seed}`),
    hashString(`1:${seed}`),
    hashString(`2:${seed}`),
    hashString(`3:${seed}`),
  ];
  if (words.every((word) => word === 0)) {
    words[3] = 1;
  }
  return words;
}

export function createRngState(seed: string): RngState {
  const state = seedWords(seed);
  const rng = new Rng(state);
  for (let i = 0; i < 8; i += 1) {
    rng.uint32();
  }
  return state;
}

export function deriveSeed(seed: string, ...labels: readonly string[]): string {
  return seedWords(JSON.stringify([seed, ...labels]))
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

function rotateLeft(word: number, bits: number): number {
  return ((word << bits) | (word >>> (32 - bits))) >>> 0;
}

export class Rng {
  constructor(private readonly state: RngState) {}

  uint32(): number {
    // xoshiro128** 1.1 uses the second state word for its output function.
    const [a, b, c, d] = this.state;
    const result = Math.imul(rotateLeft(Math.imul(b, 5), 7), 9) >>> 0;
    const nextC = c ^ a;
    const nextD = d ^ b;

    this.state[0] = (a ^ nextD) >>> 0;
    this.state[1] = (b ^ nextC) >>> 0;
    this.state[2] = (nextC ^ (b << 9)) >>> 0;
    this.state[3] = rotateLeft(nextD, 11);
    return result;
  }

  int(min: number, max: number): number {
    const size = max - min + 1;
    if (
      !Number.isSafeInteger(min) ||
      !Number.isSafeInteger(max) ||
      size < 1 ||
      size > UINT32_RANGE
    ) {
      throw new RangeError("Invalid RNG integer range.");
    }
    const limit = UINT32_RANGE - (UINT32_RANGE % size);
    let sample: number;
    do {
      sample = this.uint32();
    } while (sample >= limit);
    return min + (sample % size);
  }

  chance(percent: number): boolean {
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
      throw new RangeError("Expected an integer percentage from 0 to 100.");
    }
    return percent === 100 || (percent > 0 && this.int(1, 100) <= percent);
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length - 1)] as T;
  }

  weightedPick<T>(items: readonly { readonly value: T; readonly weight: number }[]): T {
    let total = 0;
    for (const { weight } of items) {
      if (!Number.isSafeInteger(weight) || weight < 0) {
        throw new RangeError("Expected nonnegative integer weights.");
      }
      total += weight;
    }

    let roll = this.int(0, total - 1);
    for (const { value, weight } of items) {
      if (roll < weight) {
        return value;
      }
      roll -= weight;
    }
    throw new Error("Weighted RNG draw exceeded the total weight.");
  }

  shuffle<T>(items: readonly T[]): T[] {
    const shuffled = [...items];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = this.int(0, i);
      [shuffled[i], shuffled[j]] = [shuffled[j] as T, shuffled[i] as T];
    }
    return shuffled;
  }

  roll(count: number, sides: number): number {
    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      !Number.isInteger(sides) ||
      sides < 1 ||
      sides > UINT32_RANGE ||
      !Number.isSafeInteger(count * sides)
    ) {
      throw new RangeError("Invalid dice count or number of sides.");
    }

    let total = 0;
    for (let i = 0; i < count; i += 1) {
      total += this.int(1, sides);
    }
    return total;
  }
}
