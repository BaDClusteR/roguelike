import { grain } from "../grain";
import { clamp01, HalfCells, smoothNoise } from "../half-cells";
import { drawRust } from "../hardware";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { engrave, print } from "../widgets/text";

/*
 * What the things lie in during a search, an exchange or a trade. Only the rim is a picture: the
 * middle is dark and even, a list is read there. Bodies of all kinds share one case, a piece of
 * cloth spread on the floor, so a new creature needs no picture of its own.
 */

export type CaseKind =
  "locker" | "safe" | "crate" | "pack" | "matePack" | "counter" | "cloth" | "floor";

export interface SearchCase {
  readonly kind: CaseKind;
  /** What the hands have left on the cloth: blood of that color, or the dust of old bones. */
  readonly trace?: ColorId | "dust";
  readonly seed: number;
}

/** Rows over and under the list that belong to the rim. */
export const CASE_RIM = { top: 2, bottom: 1, side: 2 } as const;
const DOOR = { locker: 7, safe: 13 } as const;
/** From this width there is room for an open door beside the list. */
const DOOR_FROM = 50;
const CACHE_LIMIT = 12;

type Side = readonly [body: ColorId, light: ColorId, dark: ColorId];
const metals = {
  locker: ["lockerSteel", "lockerLight", "lockerDark"],
  safe: ["safeSteel", "safeLight", "safeDark"],
} as const satisfies Record<string, Side>;
const cloths = {
  pack: ["packCloth", "packLight", "packDark"],
  matePack: ["matePackCloth", "matePackLight", "matePackDark"],
  cloth: ["ragCloth", "ragLight", "ragDark"],
} as const satisfies Record<string, Side>;

const doorOf = (kind: CaseKind, width: number) =>
  (kind === "locker" || kind === "safe") && width >= DOOR_FROM ? DOOR[kind] : 0;

/** Where the list goes. */
export function insideOf({ kind }: SearchCase, { x, y, width, height }: Rect): Rect {
  const left = doorOf(kind, width) + CASE_RIM.side;
  return {
    x: x + left,
    y: y + CASE_RIM.top,
    width: Math.max(0, width - left - CASE_RIM.side),
    height: Math.max(0, height - CASE_RIM.top - CASE_RIM.bottom),
  };
}

class CasePicture {
  readonly art: HalfCells;
  readonly width: number;
  readonly height: number;
  readonly door: number;

  constructor(
    readonly look: SearchCase,
    width: number,
    rows: number,
  ) {
    this.art = new HalfCells(width, rows);
    this.width = width;
    this.height = rows * 2;
    this.door = doorOf(look.kind, width);
    const { kind } = look;
    if (kind === "locker" || kind === "safe") {
      this.steel(kind);
    } else if (kind === "crate" || kind === "counter") {
      this.wood(kind === "counter");
    } else if (kind === "floor" || kind === "cloth") {
      this.slab(kind === "floor");
      if (kind === "cloth") {
        this.rag();
      }
    } else {
      this.backpack(kind);
    }
  }

  private each(paint: (x: number, y: number, rim: number) => void): void {
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        // Dots to the nearest edge of the hole in the middle; zero and less are inside it.
        const rim = Math.max(
          this.door + CASE_RIM.side - x,
          x - (this.width - 1 - CASE_RIM.side),
          CASE_RIM.top * 2 - y,
          y - (this.height - 1 - CASE_RIM.bottom * 2),
        );
        paint(x, y, rim);
      }
    }
  }

  /** The dark middle: the light comes from above and does not reach the bottom. */
  private hollow(x: number, y: number, color: ColorId): void {
    this.art.dot(x, y, color);
    this.art.dot(x, y, "background", 0.15 + (y / this.height) * 0.4);
    if (y === CASE_RIM.top * 2) {
      this.art.dot(x, y, "background", 0.5);
    }
  }

  private worn(x: number, y: number, [body, light, dark]: Side, rough = 0.2): void {
    const { seed } = this.look;
    const patch = smoothNoise(seed, x / 7, y / 6);
    this.art.dot(x, y, body);
    this.art.dot(x, y, light, (patch - 0.55) * 0.7);
    this.art.dot(x, y, dark, (0.5 - patch) * 0.9 + grain(seed + 1, x, y) * rough);
  }

  private steel(kind: keyof typeof metals): void {
    const colors = metals[kind];
    const [, light, dark] = colors;
    const { art, door, height, width } = this;
    this.each((x, y, rim) => {
      if (door && x === door - 1) {
        art.dot(x, y, "background");
      } else if (rim <= 0) {
        this.hollow(x, y, kind === "safe" ? "safeInside" : "lockerInside");
      } else {
        this.worn(x, y, colors);
        if (y === 0) {
          art.dot(x, y, light);
        } else if (y === height - 1 || x === width - 1) {
          art.dot(x, y, dark);
        } else if (rim === 1 && x >= door) {
          art.dot(x, y, dark, 0.7);
        }
      }
    });
    if (kind === "locker" && door) {
      // Slots for the air, and somebody's photograph on the inside of the door.
      for (const at of [5, 8, 11]) {
        for (let x = 1; x < door - 2; x += 1) {
          art.dot(x, at, "background", 0.75);
          art.dot(x, at + 1, light, 0.35);
        }
      }
      const photo = ["cccc", "cssc", "cssc", "cggc", "cggc", "cccc"];
      art.picture(1, Math.floor(height / 2) - 1, photo, {
        c: "awningPale",
        s: "portraitSlate",
        g: "portraitBrown",
      });
    }
    if (kind === "safe") {
      if (door) {
        this.dial(5.5, height / 2);
      }
      // Bolts stick out of the door, without it there are the holes they go into.
      const at = door ? door - 1 : width - 2;
      for (const part of [0.22, 0.5, 0.78]) {
        const y = Math.round(height * part);
        for (let x = at; x < at + (door ? 3 : 1); x += 1) {
          art.dot(x, y, door ? light : "background");
          art.dot(x, y + 1, door ? colors[0] : "background");
        }
      }
    }
  }

  private dial(cx: number, cy: number): void {
    const radius = 4.4;
    for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
      for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
        const away = Math.hypot(x - cx, y - cy);
        if (away <= radius) {
          const rib = away > radius - 1.2;
          const turn = Math.floor((Math.atan2(y - cy, x - cx) / Math.PI) * 8);
          this.art.dot(x, y, rib && turn % 2 ? "safeLight" : rib ? "safeDark" : "safeSteel");
          if (!rib) {
            this.art.dot(x, y, "safeLight", clamp01((cy - y) / 6 + 0.3));
          }
        }
      }
    }
    this.art.dot(Math.round(cx), Math.round(cy - 2), "portraitPale");
  }

  private wood(counter: boolean): void {
    const colors: Side = ["woodBody", "woodLight", "woodDark"];
    const { seed } = this.look;
    const { art, width, height } = this;
    this.each((x, y, rim) => {
      if (rim <= 0) {
        this.hollow(x, y, "woodDark");
        art.dot(x, y, "background", 0.45);
        return;
      }
      if (counter && y < CASE_RIM.top * 2) {
        const stripe = Math.floor(x / 5) % 2 === 0;
        const scallop = y === CASE_RIM.top * 2 - 1 && x % 5 !== 2;
        art.dot(x, y, scallop ? "background" : stripe ? "awningRed" : "awningPale");
        if (!scallop) {
          art.dot(x, y, "background", 0.12 + smoothNoise(seed, x / 6, y / 3) * 0.3);
        }
        return;
      }
      // Boards go along the side they make.
      const upright = x < CASE_RIM.side || x >= width - CASE_RIM.side;
      const vein = upright
        ? smoothNoise(seed, x * 1.4, y / 7)
        : smoothNoise(seed + 4, x / 9, y * 1.2);
      art.dot(x, y, colors[0]);
      art.dot(x, y, colors[1], (vein - 0.4) * 1.1);
      art.dot(x, y, colors[2], (0.45 - vein) * 1.2 + grain(seed, x, y) * 0.18);
      if (rim === 1 || (!upright && (x + 3) % 19 === 0)) {
        art.dot(x, y, colors[2], 0.65);
      }
      if (y === 0) {
        art.dot(x, y, colors[1], 0.7);
      }
    });
    if (!counter) {
      for (const x of [1, width - 2]) {
        for (const y of [1, height - 2]) {
          art.dot(x, y, "lockerLight");
        }
      }
    }
  }

  private slab(open: boolean): void {
    const { art, width, height } = this;
    const { seed } = this.look;
    this.each((x, y) => {
      const seam = x % 10 === 4 || y % 10 === 7;
      const crack = Math.abs(smoothNoise(seed, x / 6, y / 6) - 0.5) < 0.014;
      art.dot(x, y, seam || crack ? "slabSeam" : "slabBody");
      art.dot(x, y, "slabSeam", grain(seed + 2, x, y) * 0.3);
      const away = Math.hypot((x - width / 2) / width, (y - height / 2) / height) * 2;
      // The floor itself carries the list, so it is darker the closer to the words.
      art.dot(x, y, "background", open ? 0.45 + clamp01(away - 0.6) * 0.5 : 0.15);
    });
  }

  private rag(): void {
    const colors = cloths.cloth;
    const { art, width, height } = this;
    const { seed, trace } = this.look;
    const spots = Array.from({ length: 5 }, (_, index) => ({
      x: grain(seed + 11, index, 0) * width,
      y: index % 2 ? height - 1 - grain(seed + 12, index, 1) * 2 : grain(seed + 12, index, 1) * 5,
      size: 2.2 + grain(seed + 13, index, 2) * 3.5,
    }));
    this.each((x, y, rim) => {
      const edge = Math.min(x, width - 1 - x, y, height - 1 - y);
      const along = x === 0 || x === width - 1 ? y / 2.5 : x / 3;
      if (edge === 0 && smoothNoise(seed + 6, along, x < width / 2 ? 0 : 7) > 0.5) {
        return;
      }
      if (rim <= 0) {
        this.hollow(x, y, "ragInside");
      } else {
        this.worn(x, y, colors, 0.3);
        art.dot(x, y, colors[2], (x + y) % 2 ? 0.12 : 0);
        const fold = Math.sin(x / 5 + y / 2.3 + smoothNoise(seed, x / 9, y / 5) * 5);
        art.dot(x, y, fold > 0.8 ? colors[1] : colors[2], Math.abs(fold) > 0.8 ? 0.4 : 0);
      }
      if (trace === "dust") {
        const dust = smoothNoise(seed + 8, x / 6, y / 4) - 0.45;
        art.dot(x, y, "copierDust", rim <= 0 ? 0 : clamp01(dust) * 1.1);
      } else if (trace) {
        const wet = Math.max(
          ...spots.map((spot) => 1 - Math.hypot(x - spot.x, (y - spot.y) * 1.1) / spot.size),
        );
        const torn = wet + (grain(seed + 9, x, y) - 0.5) * 0.35;
        art.dot(x, y, trace, torn > 0.1 ? (rim <= 0 ? 0.3 : 0.8) : 0);
      }
    });
  }

  private backpack(kind: "pack" | "matePack"): void {
    const colors = cloths[kind];
    const [, light, dark] = colors;
    const { art, width, height } = this;
    const { seed } = this.look;
    this.each((x, y, rim) => {
      const corner = Math.min(x, width - 1 - x) + Math.min(y, height - 1 - y);
      if (corner < 2) {
        return;
      }
      if (rim <= 0) {
        this.hollow(x, y, "packInside");
        return;
      }
      this.worn(x, y, colors, 0.12);
      art.dot(x, y, dark, (x + y) % 2 ? 0.14 : 0);
      if (y < CASE_RIM.top * 2) {
        art.dot(x, y, light, 0.35 - smoothNoise(seed, x / 8, y / 4) * 0.3);
      }
      if (rim === 1 || corner < 3) {
        art.dot(x, y, dark, 0.6);
      } else if (y === 0) {
        art.dot(x, y, light, 0.8);
      }
    });
    for (const part of [0.14, 0.86]) {
      const x = Math.round(width * part) - 1;
      for (let y = 0; y < CASE_RIM.top * 2; y += 1) {
        art.dot(x, y, dark);
        art.dot(x + 1, y, dark);
        art.dot(x + 1, y, light, 0.25);
      }
      art.dot(x, 2, "copierDust");
      art.dot(x + 1, 2, "copierDust");
    }
  }
}

const pictures = new Map<string, CasePicture>();

function pictureOf(look: SearchCase, width: number, rows: number): CasePicture {
  const key = [look.kind, look.trace, look.seed, width, rows].join("/");
  let picture = pictures.get(key);
  if (!picture) {
    if (pictures.size >= CACHE_LIMIT) {
      pictures.clear();
    }
    picture = new CasePicture(look, width, rows);
    pictures.set(key, picture);
  }
  return picture;
}

/** Draws the case with its name on a plate and returns where the list goes. */
export function drawSearchCase(
  term: Terminal,
  area: Rect,
  look: SearchCase,
  label: string,
  active: boolean,
): Rect {
  const inside = insideOf(look, area);
  if (inside.width < 1 || inside.height < 1) {
    return inside;
  }
  pictureOf(look, area.width, area.height).art.draw(term, area.x, area.y);
  if (look.kind === "locker") {
    const skip = (x: number, y: number) =>
      x >= inside.x && x < inside.x + inside.width && y >= inside.y && y < inside.y + inside.height;
    drawRust(term, area, `case.${look.seed}`, 0.3, skip);
  }
  const name = ` ${label} `;
  // The plate of the side under the cursor is lit, the other one is in shadow.
  print(
    term,
    inside.x + Math.max(0, Math.floor((inside.width - name.length) / 2)),
    area.y + 1,
    name,
    active ? "bookInk" : "dim",
    active ? "bookPaper" : "slabSeam",
    inside.width,
  );
  return inside;
}

/** A line on the lower rim: the weight, the money. */
export function printOnRim(term: Terminal, area: Rect, inside: Rect, words: string): void {
  engrave(term, inside.x + 1, area.y + area.height - 1, words, "text", inside.width - 2);
}
