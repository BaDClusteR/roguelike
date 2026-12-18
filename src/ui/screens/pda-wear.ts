import { mark, splat, stream, type Unit, type BloodDot } from "./blood-dots";
export type { BloodDot } from "./blood-dots";
import { grain } from "../grain";
import type { CellPosition, GlassCrack, GlassDamage } from "../terminal";

// The state records cracked displays either way. Turn this off to stop drawing them:
// they are the only part of the device that is not made of glyphs.
export const PDA_GLASS_CRACKS = true;

// Wear is laid out in dots: a cell wide and half a cell tall, counted from the top left
// corner of the display. The display is always 80 by 50 dots, so a device looks the same
// in any window; whatever the drawn housing does not reach is simply cut off.
const GLASS = { left: 0, right: 80, top: 0, bottom: 50 };
const FRAME = { left: -8, right: 88, top: -8, bottom: 64 };

function onGlass(x: number, y: number): boolean {
  return x >= GLASS.left && x < GLASS.right && y >= GLASS.top && y < GLASS.bottom;
}

// A smear: a hand wiped across the housing. Parallel lanes of uneven length that break up
// toward the end.
function smear(dots: Map<string, BloodDot>, unit: Unit, cx: number, cy: number): void {
  const noise = Math.floor(unit() * 0x1_0000_0000);
  const angle = (unit() - 0.5) * 1.1 + (unit() < 0.5 ? 0 : Math.PI);
  const length = 9 + unit() * 15;
  const width = 3 + Math.floor(unit() * 3);
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  for (let lane = 0; lane < width; lane += 1) {
    const from = unit() * 2;
    const to = length * (0.4 + 0.6 * unit());
    for (let step = 0; step < to; step += 0.7) {
      const gap = 0.1 + 0.55 * (step / to) ** 2;
      if (step < from || grain(noise, Math.floor(step * 2), lane) < gap) {
        continue;
      }
      const across = lane - (width - 1) / 2;
      mark(
        dots,
        Math.round(cx + dx * step - dy * across),
        Math.round(cy + dy * step + dx * across),
        step < to * 0.3 ? 2 : 1,
      );
    }
  }
}

// Most stains hug the display, where even the small housing has room to show them.
function origin(unit: Unit): [number, number] {
  if (unit() < 0.6) {
    const depth = 1 + unit() * 3.5;
    const width = GLASS.right - GLASS.left;
    const height = GLASS.bottom - GLASS.top;
    const along = unit() * (width + height) * 2;
    if (along < width) {
      return [along, GLASS.top - depth];
    }
    if (along < width * 2) {
      return [along - width, GLASS.bottom + depth];
    }
    const down = along - width * 2;
    return down < height ? [GLASS.left - depth, down] : [GLASS.right - 1 + depth, down - height];
  }
  for (;;) {
    const x = FRAME.left + 2 + unit() * (FRAME.right - FRAME.left - 4);
    const y = FRAME.top + 1 + unit() * (FRAME.bottom - FRAME.top - 2);
    if (!onGlass(x, y)) {
      return [x, y];
    }
  }
}

export function pdaBlood(seed: string): BloodDot[] {
  const unit = stream(seed, "blood");
  const stains = unit() < 0.3 ? 2 : 1;
  for (;;) {
    const dots = new Map<string, BloodDot>();
    for (let index = 0; index < stains; index += 1) {
      const [x, y] = origin(unit);
      if (unit() < 0.75) {
        splat(dots, unit, x, y);
      } else {
        smear(dots, unit, x, y);
      }
    }
    // Blood stays on the housing and never covers the text. A stain that fell almost
    // entirely on the display is thrown again.
    const kept = [...dots.values()].filter(({ x, y }) => !onGlass(x, y));
    if (kept.length >= 12) {
      return kept;
    }
  }
}

interface Shape {
  readonly wobble: number;
  readonly fork: number;
}

type Trail = [x: number, y: number, travelled: number][];

// One crack is a random walk: the heading drifts at every step, the line fades toward its
// end and now and then a shorter branch splits off.
function ray(
  unit: Unit,
  cracks: GlassCrack[],
  from: readonly [number, number],
  heading: number,
  length: number,
  opacity: number,
  shape: Shape,
  depth = 0,
): Trail {
  let [x, y] = from;
  const trail: Trail = [[x, y, 0]];
  let done = 0;
  while (done < length) {
    const step = 1.2 + unit() * 2.6;
    heading += (unit() - 0.5) * shape.wobble;
    const nx = x + Math.cos(heading) * step;
    const ny = y + Math.sin(heading) * step;
    const fade = opacity * (1 - 0.75 * (done / length));
    cracks.push({
      x1: x,
      y1: y / 2,
      x2: nx,
      y2: ny / 2,
      opacity: fade,
      ...(depth === 0 && done < length * 0.3 && { wide: true as const }),
    });
    x = nx;
    y = ny;
    done += step;
    trail.push([x, y, done]);
    if (!onGlass(x, y)) {
      break;
    }
    if (depth < 2 && unit() < shape.fork) {
      const turn = (unit() < 0.5 ? -1 : 1) * (0.35 + unit() * 0.5);
      const rest = (length - done) * (0.3 + 0.4 * unit());
      ray(unit, cracks, [x, y], heading + turn, rest, fade * 0.8, shape, depth + 1);
    }
  }
  return trail;
}

function pointAt(trail: Trail, distance: number): [number, number] | undefined {
  for (let index = 1; index < trail.length; index += 1) {
    const [x1, y1, d1] = trail[index - 1]!;
    const [x2, y2, d2] = trail[index]!;
    if (d2 >= distance) {
      const part = (distance - d1) / (d2 - d1);
      return [x1 + (x2 - x1) * part, y1 + (y2 - y1) * part];
    }
  }
}

// The rings of a spider web tie neighbouring rays together, less often further out.
function rings(
  unit: Unit,
  cracks: GlassCrack[],
  rays: readonly Trail[],
  radii: readonly number[],
  chances: readonly number[],
  closed: boolean,
): void {
  radii.forEach((radius, ring) => {
    const last = closed ? rays.length : rays.length - 1;
    for (let index = 0; index < last; index += 1) {
      const a = pointAt(rays[index]!, radius * (0.85 + 0.3 * unit()));
      const b = pointAt(rays[(index + 1) % rays.length]!, radius * (0.85 + 0.3 * unit()));
      if (a && b && unit() < chances[ring]!) {
        cracks.push({ x1: a[0], y1: a[1] / 2, x2: b[0], y2: b[1] / 2, opacity: 0.5 - ring * 0.12 });
      }
    }
  });
}

// Three kinds, picked by the seed: a spider web around a hit, a single hairline from an
// edge, and a chipped corner.
export function pdaCracks(seed: string): GlassDamage {
  const unit = stream(seed, "cracks");
  const cracks: GlassCrack[] = [];
  const chips: CellPosition[][] = [];
  const width = GLASS.right;
  const height = GLASS.bottom;
  const kind = unit();
  if (kind < 0.45) {
    const edge = () => {
      const pull = unit();
      return unit() < 0.5 ? pull * pull * 0.5 : 1 - pull * pull * 0.5;
    };
    const centered = unit() < 0.3;
    const x = (centered ? 0.2 + unit() * 0.6 : edge()) * width;
    const y = (centered ? 0.2 + unit() * 0.6 : edge()) * height;
    const count = 6 + Math.floor(unit() * 5);
    const base = unit() * Math.PI * 2;
    const rays = Array.from({ length: count }, (_, index) => {
      const angle = base + ((index + (unit() - 0.5) * 0.6) * Math.PI * 2) / count;
      const length = 6 + 55 * unit() ** 2;
      return ray(unit, cracks, [x, y], angle, length, 0.75, { wobble: 0.4, fork: 0.14 });
    });
    rings(
      unit,
      cracks,
      rays,
      [2.5 + unit() * 1.5, 6 + unit() * 3, 11 + unit() * 5],
      [0.9, 0.6, 0.3],
      true,
    );
    const corners = 5 + Math.floor(unit() * 3);
    chips.push(
      Array.from({ length: corners }, (_, index) => {
        const around = (index / corners) * Math.PI * 2;
        const reach = 0.6 + unit() * 1.1;
        return { x: x + Math.cos(around) * reach, y: (y + Math.sin(around) * reach) / 2 };
      }),
    );
  } else if (kind < 0.75) {
    const side = Math.floor(unit() * 4);
    const along = 0.15 + unit() * 0.7;
    const x = side === 0 ? 0.01 : side === 1 ? width - 0.01 : along * width;
    const y = side === 2 ? 0.01 : side === 3 ? height - 0.01 : along * height;
    const tx = width * (0.25 + unit() * 0.5);
    const ty = height * (0.25 + unit() * 0.5);
    ray(unit, cracks, [x, y], Math.atan2(ty - y, tx - x), 200, 0.7, { wobble: 0.2, fork: 0.07 });
  } else {
    const right = unit() < 0.5;
    const low = unit() < 0.5;
    const x = right ? width - 0.2 : 0.2;
    const y = low ? height - 0.2 : 0.2;
    const sx = right ? -1 : 1;
    const sy = low ? -1 : 1;
    const start = Math.atan2(sy, sx) - Math.PI / 4;
    const count = 4 + Math.floor(unit() * 3);
    const rays = Array.from({ length: count }, (_, index) => {
      const angle = start + ((index + 0.5 + (unit() - 0.5) * 0.5) / count) * (Math.PI / 2);
      const length = 5 + 32 * unit() ** 2;
      return ray(unit, cracks, [x, y], angle, length, 0.8, { wobble: 0.35, fork: 0.12 });
    });
    rings(unit, cracks, rays, [3 + unit() * 2, 7 + unit() * 3], [0.9, 0.6], false);
    const a = 2 + unit() * 3;
    const b = 2 + unit() * 3;
    chips.push(
      [
        [x - sx, y - sy],
        [x + sx * a, y - sy],
        [x + sx * a * 0.45, y + sy * b * 0.5],
        [x - sx, y + sy * b],
      ].map(([px, py]) => ({ x: px!, y: py! / 2 })),
    );
  }
  return { cracks, chips };
}
