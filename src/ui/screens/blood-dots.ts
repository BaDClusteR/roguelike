import { createRngState, deriveSeed, Rng } from "../../sim/core/rng";
import { grain } from "../grain";
export interface BloodDot {
  readonly x: number;
  readonly y: number;
  // 2 for the thick middle of a stain, 1 for its thin rim.
  readonly thick: 1 | 2;
}

export type Unit = () => number;

// Every kind of wear has its own stream, so drawing one never moves another.
export function stream(seed: string, label: string): Unit {
  const rng = new Rng(createRngState(deriveSeed(seed, label)));
  return () => rng.uint32() / 0x1_0000_0000;
}

export function mark(dots: Map<string, BloodDot>, x: number, y: number, thick: 1 | 2): void {
  const key = `${x},${y}`;
  const known = dots.get(key);
  if (!known || known.thick < thick) {
    dots.set(key, { x, y, thick });
  }
}

// A splat: overlapping blobs give a lobed outline and noise roughens its edge, droplets
// fly off to one side, and a run or two trickles down and ends in a bead.
export function splat(dots: Map<string, BloodDot>, unit: Unit, cx: number, cy: number): void {
  const noise = Math.floor(unit() * 0x1_0000_0000);
  const radius = 2.2 + unit() * 2.6;
  const lobes = Array.from({ length: 3 + Math.floor(unit() * 3) }, () => ({
    x: cx + (unit() - 0.5) * radius * 1.2,
    y: cy + (unit() - 0.5) * radius * 1.2,
    size: radius * (0.5 + 0.5 * unit()),
  }));
  const reach = Math.ceil(radius * 2.4);
  for (let y = Math.floor(cy - reach); y <= cy + reach; y += 1) {
    for (let x = Math.floor(cx - reach); x <= cx + reach; x += 1) {
      let field = 0;
      for (const lobe of lobes) {
        const distance = (x + 0.5 - lobe.x) ** 2 + (y + 0.5 - lobe.y) ** 2;
        field += (lobe.size * lobe.size) / (distance + 0.3);
      }
      field *= 0.8 + 0.4 * grain(noise, x, y);
      if (field > 2.6) {
        mark(dots, x, y, 2);
      } else if (field > 1.25) {
        mark(dots, x, y, 1);
      }
    }
  }
  const toward = unit() * Math.PI * 2;
  const drops = 4 + Math.floor(unit() * 8);
  for (let drop = 0; drop < drops; drop += 1) {
    const angle = toward + (unit() + unit() + unit() - 1.5) * 0.9;
    const distance = radius * (1.5 + 2.4 * unit() * unit());
    const x = Math.round(cx + Math.cos(angle) * distance);
    const y = Math.round(cy + Math.sin(angle) * distance);
    mark(dots, x, y, unit() < 0.4 ? 2 : 1);
    if (distance > radius * 2.4 && unit() < 0.6) {
      // A far droplet lands at an angle and leaves a short streak.
      mark(dots, x + Math.round(Math.cos(angle)), y + Math.round(Math.sin(angle)), 1);
    }
  }
  const runs = unit() < 0.65 ? 1 + Math.floor(unit() * 2) : 0;
  for (let run = 0; run < runs; run += 1) {
    let x = Math.round(cx + (unit() - 0.5) * radius * 1.4);
    let y = Math.round(cy);
    while (dots.has(`${x},${y + 1}`)) {
      y += 1;
    }
    const length = 3 + Math.floor(unit() * unit() * 16);
    for (let step = 1; step <= length; step += 1) {
      if (unit() < 0.08) {
        x += unit() < 0.5 ? -1 : 1;
      }
      mark(dots, x, y + step, step < length * 0.35 ? 2 : 1);
    }
    mark(dots, x, y + length + 1, 2);
    if (unit() < 0.5) {
      mark(dots, x + (unit() < 0.5 ? -1 : 1), y + length + 1, 1);
    }
  }
}
