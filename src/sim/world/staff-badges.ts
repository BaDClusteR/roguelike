import { createRngState, deriveSeed, Rng } from "../core/rng";
import type { ContentRegistry } from "../templates";
import type { FacilityTemplate } from "./facility";
import { pdaSitePrefix } from "./pda";
import type { FacilityTracesPlan } from "./traces";

const hair = ["black", "chestnut", "brown", "copper", "blond", "grey"] as const;
const skin = ["pale", "fair", "warm", "tan", "bronze"] as const;
const clothing = ["slate", "sage", "navy", "linen", "clay"] as const;

export interface StaffBadge {
  readonly number: number;
  readonly barcode: string;
  readonly hair: (typeof hair)[number];
  readonly skin: (typeof skin)[number];
  readonly clothing: (typeof clothing)[number];
}

const fields = { site: 17, employee: 10, level: 5, room: 12, job: 8 } as const;
type BadgeData = Record<keyof typeof fields, number>;

// CRC-16/CCITT-FALSE on the 52 data bits, MSB first, without byte padding.
function checksum(bits: string): string {
  let crc = 0xffff;
  for (const bit of bits) {
    const feedback = (crc >>> 15) ^ Number(bit);
    crc = ((crc << 1) & 0xffff) ^ (feedback ? 0x1021 : 0);
  }
  return crc.toString(2).padStart(16, "0");
}

const keys = Object.keys(fields) as (keyof BadgeData)[];

export function encodeBadge(data: BadgeData): string {
  const bits = keys
    .map((key) => {
      const value = data[key];
      const width = fields[key];
      if (!Number.isInteger(value) || value < 0 || value >= 1 << width) {
        throw new RangeError(`Badge field out of bounds: ${key}`);
      }
      return value.toString(2).padStart(width, "0");
    })
    .join("");
  return bits + checksum(bits);
}

export function decodeBadge(bits: string): BadgeData | undefined {
  if (!/^[01]{68}$/u.test(bits) || checksum(bits.slice(0, 52)) !== bits.slice(52)) {
    return;
  }
  let offset = 0;
  return Object.fromEntries(
    keys.map((key) => {
      const start = offset;
      offset += fields[key];
      return [key, parseInt(bits.slice(start, offset), 2)];
    }),
  ) as BadgeData;
}

type Roster = Pick<FacilityTracesPlan, "seed" | "staff">;
const issued = new WeakMap<Roster, ReadonlyMap<string, StaffBadge>>();

// The saved roster and its seed are sufficient to reissue identical badges after loading.
export function staffBadges(
  plan: Roster,
  content: ContentRegistry,
  worldSeed: string,
  facility: FacilityTemplate,
): ReadonlyMap<string, StaffBadge> {
  const cached = issued.get(plan);
  if (cached) {
    return cached;
  }
  const badges = new Map<string, StaffBadge>();
  const site = pdaSitePrefix(content, worldSeed, facility.levels[0]!.id, []);
  const rng = new Rng(createRngState(deriveSeed(plan.seed, "staff-badges")));
  const numbers = rng.shuffle(
    Array.from({ length: Math.max(999, plan.staff.length) }, (_, i) => i + 1),
  );
  for (const person of plan.staff) {
    // Preserve the palette of pre-existing portraits: the old random barcode took three draws.
    rng.uint32();
    rng.uint32();
    rng.uint32();
    const number = numbers.pop()!;
    const level = facility.levels.findIndex(({ id }) => id === person.work.level) + 1;
    badges.set(person.id, {
      number,
      barcode: encodeBadge({
        site,
        employee: number,
        level,
        room: person.work.room,
        job: Number(person.job),
      }),
      hair: rng.pick(hair),
      skin: rng.pick(skin),
      clothing: rng.pick(clothing),
    });
  }
  issued.set(plan, badges);
  return badges;
}
