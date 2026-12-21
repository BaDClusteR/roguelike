import type { Point } from "../sim/core/geometry";
import type { GridSize } from "../sim/core/grid";
import { cellIndex } from "../sim/core/grid";
import type { WeatherKind } from "../sim/world/weather";
import { grain } from "./grain";
import type { ColorId, Terminal, Tint } from "./terminal";

// Weather is drawn with the same signs and cell colors as the map. Everything here is a function
// of a clock in milliseconds, so nothing is stored, and a stopped clock leaves drops in the air.

export interface WeatherSign {
  readonly ch: string;
  readonly tone: ColorId;
  readonly opacity: number;
}

export interface Sky {
  readonly kind: WeatherKind;
  // From 0 to 1.
  readonly strength: number;
  readonly clock: number;
}

type Cells = (point: Point) => boolean;
type Signs = Map<number, WeatherSign>;

// Below this share of brightness the glow of a lamp does not color a drop.
const LIGHT_SHARE = 0.8;
// The noise was tuned on a grid of dots, four to a cell in width and nine in height.
const DOTS = { x: 4, y: 9 };

function smooth(seed: number, x: number, y: number): number {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const ease = (part: number) => part * part * (3 - 2 * part);
  const u = ease(x - left);
  const v = ease(y - top);
  const upper = grain(seed, left, top) * (1 - u) + grain(seed, left + 1, top) * u;
  const lower = grain(seed, left, top + 1) * (1 - u) + grain(seed, left + 1, top + 1) * u;
  return upper * (1 - v) + lower * v;
}

// Smooth noise whose values are ranks: "below 0.2" is a fifth of the ground for any seed.
function cloudField(seed: number, size: number): (x: number, y: number) => number {
  const raw = (x: number, y: number) =>
    0.62 * smooth(seed, x / size, y / size) +
    0.26 * smooth(seed + 1, (2 * x) / size, (2 * y) / size) +
    0.12 * smooth(seed + 2, (4 * x) / size, (4 * y) / size);
  const side = 64;
  const samples = Array.from({ length: side * side }, (_, i) =>
    raw((i % side) * size * 0.37, Math.floor(i / side) * size * 0.37),
  ).sort((a, b) => a - b);
  const steps = 64;
  const knots = Array.from(
    { length: steps + 1 },
    (_, i) => samples[Math.round((i * (samples.length - 1)) / steps)]!,
  );
  return (x, y) => {
    const value = raw(x, y);
    let low = 0;
    let high = steps;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (knots[middle]! <= value) {
        low = middle;
      } else {
        high = middle;
      }
    }
    const width = knots[high]! - knots[low]!;
    const part = width > 0 ? (value - knots[low]!) / width : 0;
    return Math.max(0, Math.min(1, (low + part) / steps));
  };
}

const nearMist = cloudField(821, 32);
const farMist = cloudField(831, 64);
const clouds = cloudField(841, 64);
const hollows = cloudField(851, 16);

// Puddles stand in the hollows, at most on a fifth of the ground. Each place has its own.
export function isPuddle(point: Point, wetness: number, place: number): boolean {
  return (
    wetness > 0.03 &&
    hollows((point.x + (place % 997)) * DOTS.x, (point.y + (place % 991)) * DOTS.y * 1.5) <
      wetness * 0.2
  );
}

export function cloudShade(point: Point, { kind, strength, clock }: Sky): number {
  if (kind !== "overcast" && kind !== "storm") {
    return 0;
  }
  const drift = (clock / 1000) * (kind === "storm" ? 26 : 7);
  const cover = (clouds(point.x * DOTS.x - drift, point.y * DOTS.y - drift * 0.3) - 0.45) * 3;
  return Math.max(0, Math.min(1, cover)) * strength * (kind === "storm" ? 0.35 : 0.72);
}

// Two sliding layers, thinner around the hero and fading at the edge of the map.
export function mistDensity(point: Point, map: GridSize, hero: Point, sky: Sky): number {
  if (sky.kind !== "fog") {
    return 0;
  }
  const seconds = sky.clock / 1000;
  const x = point.x * DOTS.x;
  const y = point.y * DOTS.y;
  const mist =
    0.55 * nearMist(x - seconds * 5, y + seconds * 0.9) +
    0.45 * farMist(x - seconds * 2.2, y - seconds * 0.5);
  const away = Math.sqrt((point.x - hero.x) ** 2 + (point.y - hero.y) ** 2);
  const far = Math.max(0, Math.min(1, (away - 1.5) / 6));
  const edge = Math.min(point.x, point.y, map.width - 1 - point.x, map.height - 1 - point.y) + 0.5;
  const body = Math.max(0, Math.min(1, (mist - 0.22) * 1.5)) * (0.3 + 0.7 * far) + far * 0.2;
  return Math.min(1, body * Math.min(1, edge / 2.5)) * sky.strength;
}

const FLASH_EVERY = 8000;

// Two quick bursts and an afterglow, far below three flashes a second.
export function lightningFlash({ kind, clock }: Sky): number {
  if (kind !== "storm") {
    return 0;
  }
  const slot = Math.floor(clock / FLASH_EVERY);
  const age = clock - slot * FLASH_EVERY - 1500 - grain(861, slot, 1) * 5500;
  if (age < 0 || age > 620) {
    return 0;
  }
  if (age < 70) {
    return 1;
  }
  if (age < 150) {
    return 0.25;
  }
  return age < 220 ? 0.85 : 0.6 * (1 - (age - 220) / 400);
}

// A drop comes down cell by cell to its own point, then splashes or leaves a ring on water.
export function fallingDrops(
  map: GridSize,
  { kind, strength, clock }: Sky,
  open: Cells,
  puddle: Cells,
): Signs {
  const signs: Signs = new Map();
  const storm = kind === "storm";
  if (!storm && kind !== "rain") {
    return signs;
  }
  const put = (x: number, y: number, ch: string, opacity: number) => {
    if (x >= 0 && x < map.width && y >= 0 && open({ x, y })) {
      signs.set(cellIndex({ x, y }, map.width), { ch, tone: "rain", opacity });
    }
  };
  const step = storm ? 42 : 60;
  const count = Math.round(map.width * map.height * (storm ? 0.8 : 0.45) * strength);
  for (let i = 0; i < count; i += 1) {
    // A weak rain is a drizzle: only the small drops of the distance.
    const near = i % 3 === 0 && grain(885, i, 3) < (storm ? 1 : (strength - 0.2) * 2);
    const path = near ? 4 : 3;
    const period = step * path + 260 + grain(881, i, 1) * 520;
    const at = clock + grain(882, i, 2) * period;
    const lap = Math.floor(at / period);
    const age = at - lap * period;
    const x = Math.floor(grain(883, i, lap) * map.width);
    const y = Math.floor(grain(884, i, lap) * map.height);
    if (!open({ x, y })) {
      continue;
    }
    // Gusts walk over the map as curtains: some ground is always left between them.
    const born = (clock - age) / 1000;
    if (clouds(x * DOTS.x - born * 90, y * DOTS.y - born * 50) < (storm ? 0.3 : 0.12)) {
      continue;
    }
    const opacity = near ? 0.9 : 0.55;
    const left = path - 1 - Math.floor(age / step);
    if (left >= 0) {
      // Never "/": that is an open door.
      put(x - (storm ? left : 0), y - left, storm ? "\\" : near ? "|" : "'", opacity);
      continue;
    }
    const phase = Math.floor((age - path * step) / 80);
    if (puddle({ x, y })) {
      const ring = ["°", "o", "O"][phase];
      if (ring) {
        put(x, y, ring, opacity * [0.95, 0.75, 0.4][phase]!);
      }
    } else if (phase < 2) {
      put(x, y, phase ? "." : ",", opacity * (phase ? 0.6 : 0.9));
    }
  }
  return signs;
}

// Sparks over a dry fire, steam over a wet one. They rise at most three cells and stop at a wall.
export function fireSigns(
  signs: Signs,
  map: GridSize,
  fire: Point,
  clock: number,
  { soaked, windy }: { readonly soaked: boolean; readonly windy: boolean },
  open: Cells,
): void {
  const own = cellIndex(fire, map.width);
  for (let i = 0; i < 3; i += 1) {
    const life = 1100 + grain(886, own, i) * 800;
    const at = clock + grain(887, own, i) * life;
    const lap = Math.floor(at / life);
    const part = at / life - lap;
    const rise = 1 + Math.floor(part * 3);
    const drift = (grain(888, own * 3 + i, lap) - 0.4) * 1.6 + (windy ? part * 1.4 : 0);
    const x = fire.x + Math.round(drift);
    const clear = Array.from({ length: rise }, (_, row) => ({ x, y: fire.y - 1 - row })).every(
      open,
    );
    if (!clear) {
      continue;
    }
    signs.set(cellIndex({ x, y: fire.y - rise }, map.width), {
      ch: soaked ? ['"', "'", "·"][rise - 1]! : part < 0.7 ? "'" : "·",
      tone: soaked ? "smoke" : part < 0.45 ? "fireLight" : "flareLight",
      opacity: (1 - part) * (soaked ? 0.75 : 1),
    });
  }
}

export function mothSigns(
  signs: Signs,
  map: GridSize,
  lamp: Point,
  clock: number,
  open: Cells,
): void {
  for (let i = 0; i < 2; i += 1) {
    const turn = (clock / 1000) * (1.5 + i * 0.7) + i * 2.4 + lamp.x;
    const point = {
      x: lamp.x + Math.round(Math.cos(turn) * 1.6),
      y: lamp.y + Math.round(Math.sin(turn * 1.3)),
    };
    if (open(point)) {
      signs.set(cellIndex(point, map.width), { ch: "'", tone: "warmLight", opacity: 0.85 });
    }
  }
}

// Draws a sign whose color leans toward a light nearby. Two glyphs, one over the other, give
// exactly the color between the two roles, so a drop warms up cell by cell on its way to a lamp.
export function drawWeatherSign(
  term: Terminal,
  cell: Point,
  { ch, tone, opacity }: WeatherSign,
  brightness: number,
  light?: { readonly tone: ColorId; readonly share: number },
  bg?: ColorId,
  haze?: Tint,
): void {
  const visible = opacity * brightness;
  const share = light && tone === "rain" ? light.share * LIGHT_SHARE : 0;
  const over = visible * share;
  term.put(cell.x, cell.y, ch, tone, bg, (visible - over) / (1 - over), haze);
  if (light && over > 0.01) {
    term.overlayGlyph(cell.x, cell.y, ch, light.tone, over);
  }
}
