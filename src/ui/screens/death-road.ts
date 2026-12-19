import { grain } from "../grain";
import { clamp01, HalfCells, rise, smoothNoise } from "../half-cells";
import type { ColorId, Terminal } from "../terminal";

/*
 * The end of the way above the ground: a road under heavy clouds, the Courier lying on it and the
 * parcel beside. The day leaves, the grass grows. Everything is a function of the time since the
 * scene began and is counted from the lower right corner, so a larger window shows more sky.
 */

/** The size the picture was drawn for, in dots. */
const PLAN = { width: 100, height: 72 };
const HORIZON = 46;

const LYING = ["..............", ".......ccc....", "kkccccccccchh.", "kkccccccccchh."];
const STEPS = [
  [".hh.", ".hh.", "hhh.", "hhh.", ".hh.", ".h.h"],
  [".hh.", ".hh.", "hhh.", "hhh.", ".hh.", ".hh."],
];
const CROW = [".kk", "kkk", ".k."];

export interface RoadEnd {
  /** Since the scene began, in milliseconds. */
  readonly time: number;
  /** How dark it was at the last moment: 0 is day, 1 is deep night. */
  readonly night: number;
  readonly rain: boolean;
}

export function drawRoadEnd(term: Terminal, { time, night: from, rain }: RoadEnd): void {
  const picture = new HalfCells(term.cols, term.rows);
  const { width, height } = picture;
  const left = width - PLAN.width;
  const top = height - PLAN.height;
  const night = from + (1 - from) * clamp01(time / 26000);
  const horizon = top + HORIZON;
  const ridge = (x: number) => horizon - 6 + Math.round((smoothNoise(21, x / 17, 1) - 0.5) * 9);

  // Clouds go slowly: the sky needs no more than three frames a second.
  const drift = Math.floor(time / 320) * 320;
  for (let y = 0; y < horizon + 4; y += 1) {
    const low = clamp01(y / horizon);
    const down = rise(low, 0.55, 1);
    const far = 0.35 + 0.65 * low;
    for (let x = 0; x < width; x += 1) {
      const px = x - left;
      if (y > ridge(px) + 1) {
        continue;
      }
      const cloud =
        smoothNoise(11, (px + drift / 420) / (15 * far + 5), y / (3.5 * (1.5 - low))) * 0.62 +
        smoothNoise(12, (px + drift / 260) / 8, y / 2.6) * 0.38;
      const lit = clamp01((cloud - 0.34) * 2.1);
      const deep = rise(low, 0.7, 1);
      picture.mix(x, y, [
        ["duskCloud", (1 - night) * (1 - down) * (1 - lit)],
        ["duskCloudLit", (1 - night) * (1 - down) * lit],
        ["duskLow", (1 - night) * down * (1 - lit)],
        ["duskLowLit", (1 - night) * down * lit],
        ["nightSky", night * (1 - deep) * (1 - lit)],
        ["nightCloud", night * (1 - deep) * lit],
        ["nightLow", night * deep],
      ]);
    }
  }
  const shaded = (x: number, y: number, color: ColorId, depth: number) => {
    picture.dot(x, y, color);
    picture.dot(x, y, "nightSky", depth * night);
  };
  for (let x = 0; x < width; x += 1) {
    const px = x - left;
    for (let y = ridge(px); y < horizon + 12; y += 1) {
      shaded(x, y, "duskHill", 0.75);
    }
  }
  // Late at night somebody small goes along the ridge and does not look down.
  const walked = Math.floor((time - 15000) / 190);
  if (walked > 0 && walked < 62) {
    const px = PLAN.width - walked;
    const y = ridge(px + 1) - 6;
    picture.picture(left + px, y, STEPS[Math.floor(walked / 2) % 2]!, { h: "sceneShadow" });
    picture.dot(left + px - 1, y + 3, "warmLight");
  }
  for (let x = 0; x < width; x += 1) {
    const px = x - left;
    for (
      let y = horizon + 4 + Math.round((smoothNoise(22, px / 9, 1) - 0.5) * 6);
      y < height;
      y += 1
    ) {
      const speck = grain(23, px, y - top);
      const road = y > top + 58 && y < top + 64;
      picture.dot(x, y, road ? "duskRoad" : "duskGrassDark");
      picture.dot(x, y, road ? "duskRoadDark" : "duskGrass", speck);
      picture.dot(x, y, "nightSky", 0.72 * night);
    }
  }
  for (const pole of [48, 82]) {
    for (let y = 34; y < 58; y += 1) {
      shaded(left + pole, top + y, "duskPole", 0.6);
    }
    for (let dx = -2; dx <= 2; dx += 1) {
      shaded(left + pole + dx, top + 36, "duskPole", 0.6);
    }
  }
  for (let x = 48; x <= 82; x += 1) {
    const sag = Math.round(4 - 4 * ((x - 65) / 17) ** 2);
    picture.dot(left + x, top + 36 + sag, "sceneShadow", 0.7);
  }
  const still = (
    x: number,
    y: number,
    rows: readonly string[],
    tones: Readonly<Record<string, ColorId>>,
  ) => {
    picture.picture(left + x, top + y, rows, tones);
    const shade = Object.fromEntries(
      Object.keys(tones).map((letter) => [letter, "nightSky" as const]),
    );
    picture.picture(left + x, top + y, rows, shade, 0.48 * night);
  };
  still(59, 57, LYING, { c: "sceneCloth", k: "sceneBoot", h: "sceneSkin" });
  still(77, 58, ["bbtbbb", "tttttt", "bbtbbb", "bbtbbb"], { b: "sceneBox", t: "sceneTape" });
  // Grass takes its own.
  const grown = rise(time, 4000, 24000);
  for (let x = 54; x < 90; x += 1) {
    const blades = Math.round(grain(31, x, 1) * 6 * grown);
    const sway = Math.round(Math.sin(Math.floor(time / 200) / 3.5 + x / 3) * 0.6);
    for (let dy = 0; dy < blades; dy += 1) {
      shaded(
        left + x + (dy > 2 ? sway : 0),
        top + 63 - dy,
        dy > 2 ? "duskBlade" : "duskGrass",
        0.6,
      );
    }
  }
  if (time > 5000) {
    const hop = Math.floor(time / 900) % 4 === 0 ? 1 : 0;
    picture.picture(left + 78, top + 55 - hop, CROW, { k: "sceneShadow" });
  }
  if (rain) {
    drawDrops(picture, time, night);
  }
  // Darkness from the left, where the words stand.
  const solid = 40;
  for (let x = 0; x < solid + 16; x += 1) {
    const dark = 0.86 * clamp01((solid + 16 - x) / 16);
    for (let y = 0; y < height; y += 1) {
      picture.dot(x, y, "background", dark);
    }
  }
  picture.draw(term);
}

function drawDrops(picture: HalfCells, time: number, night: number): void {
  const { width, height } = picture;
  const frame = Math.floor(time / 50);
  for (let index = 0; index < width * 0.7; index += 1) {
    const speed = 2 + Math.floor(grain(41, index, 0) * 2);
    const at = frame * speed + Math.floor(grain(42, index, 0) * 997);
    const lap = Math.floor(at / (height + 6));
    const y = at % (height + 6);
    const x = Math.floor(grain(43, index, lap) * width);
    for (let tail = 0; tail < speed; tail += 1) {
      picture.dot(x, y - tail, "rain", (0.42 - tail * 0.1) * (1 - 0.45 * night));
    }
  }
}
