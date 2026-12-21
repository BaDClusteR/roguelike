import { grain } from "../grain";
import { clamp01, smoothNoise } from "../half-cells";
import type { ColorId, Terminal, Tint } from "../terminal";
import { fill, type Rect } from "../widgets/box";
import { drawRust } from "../hardware";
import { engrave } from "../widgets/text";

/*
 * The tester of passes: a portable computer that has been lying in a drawer for a century and a half.
 * Its plastic has gone yellow, there is dust in the corners, and somebody's fingers have left trails.
 */

const UPPER = 3;
const LOWER = 12;

/** Plastic does not rust, but the steel under it does, and it comes out at the seams. */
const RUST = 0.42;

/** Yellowed plastic with a light upper edge and a dark lower one. */
export function drawOldPlastic(term: Terminal, area: Rect, seed: number): void {
  const { x, y, width, height } = area;
  const dots = height * 2;
  fill(term, area, "copierBody");
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const layers: Tint[] = [];
      for (const [dot, quarters] of [
        [row * 2, UPPER],
        [row * 2 + 1, LOWER],
      ] as const) {
        const add = (color: ColorId, opacity: number) => {
          const value = Math.round(clamp01(opacity) * 20) / 20;
          if (value > 0) {
            layers.push({ color, opacity: value, backgroundOnly: true, quarters });
          }
        };
        if (dot === 0 || dot === dots - 1) {
          add(dot ? "copierDark" : "copierLight", 1);
          continue;
        }
        add("copierSun", (smoothNoise(seed, col / 22, dot / 14) - 0.3) * 0.55);
        const edge = Math.min(col, width - 1 - col, dot, dots - 1 - dot);
        const dust = smoothNoise(seed + 5, col / 5, dot / 4) * 0.5 + Math.max(0, 5 - edge) * 0.07;
        const trail = Math.abs(Math.sin(col / 9 + 1.3) * 5 + height * 0.9 - dot) < 2.4;
        const wiped = trail && smoothNoise(seed + 9, col / 12, 0) > 0.42;
        if (dust > 0.36 && !wiped) {
          add(
            "copierDust",
            Math.min(0.3, (dust - 0.36) * 1.1) * (0.5 + grain(seed + 2, col, dot) * 0.8),
          );
        }
        if (grain(seed + 3, col, dot) > 0.985) {
          add("copierDark", 0.35);
        }
      }
      if (layers.length) {
        term.tint({ x: x + col, y: row + y, width: 1, height: 1 }, layers);
      }
    }
  }
  drawRust(term, area, `copier.${seed}`, RUST);
}

/** The case with its name and lamp, and a hole for the screen. Returns where the screen is. */
export function drawCopierCase(term: Terminal, area: Rect, title: string, lit: boolean): Rect {
  const { x, y, width, height } = area;
  drawOldPlastic(term, area, 2711);
  engrave(term, x + 3, y + 1, title, "copierDark", width - 8);
  term.letter(x + width - 4, y + 1, "●", lit ? "pdaGreen" : "copierDark");
  const glass = { x: x + 3, y: y + 2, width: width - 6, height: height - 5 };
  fill(term, { ...glass, x: glass.x - 1, width: glass.width + 2 }, "copierSeam");
  fill(term, glass, "plasmaBack");
  return glass;
}

export interface CopierLamps {
  readonly reading: boolean;
  readonly written: boolean;
}

/** Letters of the keyboard, the two long words on its right and what is printed on the case. */
export interface CopierPrint {
  readonly title: string;
  readonly name: string;
  readonly model: string;
  readonly power: string;
  readonly reading: string;
  readonly written: string;
  readonly rows: readonly string[];
  readonly reset: string;
  readonly enter: string;
}

const GLASS_WIDTH = 52;
const KEYBOARD_ROWS = 7;
/** Keys pressed more often than others have lost their letters. */
const BALD = new Set([16, 18]);

/**
 * The whole computer on a table: the screen, the panel with the lamps and, when there is room, the
 * keyboard. Keys under the screen are drawn for the given number of names.
 */
export function drawCopierDesk(
  term: Terminal,
  area: Rect,
  words: CopierPrint,
  lamps: CopierLamps,
  keys: number,
  tall: boolean,
): { glass: Rect; keys: Rect[] } {
  const { x, y, width, height } = area;
  term.tint({ x: x + 2, y: y + 1, width, height }, [{ color: "restDark", opacity: 0.75 }]);
  drawOldPlastic(term, area, 2711);
  for (const col of [x, x + width - 1]) {
    term.tint({ x: col, y, width: 1, height: 1 }, [
      { color: "background", opacity: 1, backgroundOnly: true, quarters: UPPER },
    ]);
  }
  const lid = height - (tall ? KEYBOARD_ROWS : 0);
  const glass = { x: x + 3, y: y + 2, width: GLASS_WIDTH, height: lid - 4 };
  fill(term, { ...glass, x: glass.x - 1, width: glass.width + 2 }, "copierSeam");
  fill(term, glass, "plasmaBack");
  term.tint(
    { ...glass, x: glass.x - 1, y: glass.y + glass.height, width: glass.width + 2, height: 1 },
    [{ color: "copierLight", opacity: 1, backgroundOnly: true, quarters: UPPER }],
  );
  engrave(term, x + 3, y + 1, words.title, "copierDark", GLASS_WIDTH);

  const panel = x + width - 17;
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 14; col += 2) {
      term.tint({ x: panel + col, y: y + 2 + row, width: 1, height: 1 }, [
        { color: "copierDark", opacity: 1, backgroundOnly: true, quarters: LOWER },
      ]);
    }
  }
  engrave(term, panel, y + 6, words.name, "copierDark");
  engrave(term, panel, y + 7, words.model, "copierDark");
  // A paler patch: a label used to be here and kept the sun away.
  if (lid > 14) {
    term.tint({ x: panel + 1, y: y + 8, width: 12, height: 2 }, [
      { color: "copierLight", opacity: 0.3, backgroundOnly: true },
    ]);
  }
  const lamp = (row: number, on: boolean, color: ColorId, label: string) => {
    term.letter(panel, y + lid - 5 + row, "●", on ? color : "copierBay");
    engrave(term, panel + 2, y + lid - 5 + row, label, "copierDark");
  };
  lamp(0, true, "pdaGreen", words.power);
  lamp(1, lamps.reading, "padAlarm", words.reading);
  lamp(2, lamps.written, "warn", words.written);

  const step = Math.floor(glass.width / keys);
  const rects = Array.from({ length: keys }, (_, index) =>
    drawCopierKey(
      term,
      glass.x + index * step + Math.floor((step - 7) / 2),
      glass.y + glass.height,
      index === 0,
    ),
  );
  if (tall) {
    drawKeyboard(term, { x, y: y + lid, width, height: KEYBOARD_ROWS }, words);
  }
  return { glass, keys: rects };
}

function drawKeyboard(term: Terminal, { x, y, width }: Rect, words: CopierPrint): void {
  // The hinge.
  term.tint({ x: x + 1, y, width: width - 2, height: 1 }, [
    { color: "copierDark", opacity: 1, backgroundOnly: true, quarters: UPPER },
    { color: "copierLight", opacity: 1, backgroundOnly: true, quarters: LOWER },
  ]);
  for (const at of [8, width - 14]) {
    fill(term, { x: x + at, y, width: 6, height: 1 }, "copierBay");
  }
  const bay = { x: x + 3, y: y + 1, width: width - 6, height: KEYBOARD_ROWS - 1 };
  fill(term, bay, "copierBay");
  term.tint({ ...bay, height: 1 }, [
    { color: "copierDark", opacity: 1, backgroundOnly: true, quarters: UPPER },
  ]);
  let number = 0;
  words.rows.forEach((letters, row) => {
    [...letters].forEach((letter, index) => {
      const left = bay.x + 2 + [0, 2, 3, 5][row % 4]! + index * 5;
      const bald = BALD.has(number - 10);
      number += 1;
      const cap = { x: left, y: bay.y + 1 + row, width: 4, height: 1 };
      fill(term, { ...cap, width: 3 }, bald ? "copierCapLight" : "copierCap");
      term.put(left + 3, cap.y, "▐", "copierCapDark", bald ? "copierCapLight" : "copierCap");
      if (!bald) {
        term.letter(left + 1, cap.y, letter, "copierDark");
      }
    });
  });
  const right = bay.x + bay.width - 11;
  const block = (row: number, label: string, color: ColorId) => {
    fill(term, { x: right, y: bay.y + 1 + row, width: 9, height: 1 }, color);
    const middle = right + Math.floor((9 - [...label].length) / 2);
    engrave(term, middle, bay.y + 1 + row, label, "copierDust");
  };
  block(0, words.reset, "copierKey");
  block(1, words.enter, "copierGrey");
  block(2, "↵", "copierGrey");
  block(3, "▲", "copierGrey");
  const space = { x: bay.x + 16, y: bay.y + 5, width: 30, height: 1 };
  fill(term, space, "copierCap");
  term.tint(space, [{ color: "copierCapDark", opacity: 1, backgroundOnly: true, quarters: LOWER }]);
}

/** A key under the screen; its name is on the screen right above it. */
export function drawCopierKey(term: Terminal, x: number, y: number, main: boolean): Rect {
  const rect = { x, y, width: 7, height: 1 };
  fill(term, rect, main ? "copierKey" : "copierGrey");
  term.tint(rect, [
    {
      color: main ? "copierKeyLight" : "copierGreyLight",
      opacity: 1,
      backgroundOnly: true,
      quarters: UPPER,
    },
  ]);
  return rect;
}
