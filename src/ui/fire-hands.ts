import type { CellPosition, Terminal } from "./terminal";
import type { Rect } from "./widgets/box";
import { wrapText } from "./widgets/text";

/** What is said while the hero warms their hands, and when every sentence begins. */
const SENTENCES = [
  { key: "ui.world.hands.1", at: 600 },
  { key: "ui.world.hands.2", at: 4_200 },
  { key: "ui.world.hands.3", at: 8_000 },
  { key: "ui.world.hands.4", at: 11_800 },
] as const;
/** The last sentence begins to go out here, and the warmth goes with it. */
const HOLD_MS = 19_500;
const FALL_MS = 4_000;
/** The keys under the map leave and come back this slowly. */
const KEYS_MS = 900;
const END_MS = HOLD_MS + FALL_MS + 300;
const WORDS_MS = { in: 700, out: 500 } as const;

/** The warmth at the fire itself, and what of it lies over the whole window. */
const GLOW = 0.23;
const HAZE = 0.023;
/** How far it goes at least, in rows. */
const REACH = 27;

/** How the scene looks at one moment; all parts go from 0 to 1. */
export interface HandsLook {
  readonly warm: number;
  readonly sentence?: { readonly key: string; readonly alpha: number };
  /** How far the keys under the map are gone. */
  readonly busy: number;
}

/** The scene by the milliseconds since its start. `left` is when a key has broken it off. */
export interface Hands {
  readonly ms: number;
  readonly left?: number;
}

const smoothstep = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const band = (ms: number, from: number, rise: number, to: number, fall: number) =>
  smoothstep((ms - from) / rise) * (1 - smoothstep((ms - to) / fall));

export function handsLook({ ms, left }: Hands): HandsLook {
  if (left !== undefined && ms > left) {
    // Whatever there was goes away from where it stood: the words first, then the keys come back.
    const { warm, sentence, busy } = handsLook({ ms: left });
    const gone = ms - left;
    return {
      warm: warm * (1 - smoothstep(gone / FALL_MS)),
      ...(sentence && {
        sentence: { ...sentence, alpha: sentence.alpha * (1 - smoothstep(gone / WORDS_MS.out)) },
      }),
      busy: busy * (1 - smoothstep((gone - WORDS_MS.out) / KEYS_MS)),
    };
  }
  const index = SENTENCES.filter(({ at }) => ms >= at).length - 1;
  const sentence = SENTENCES[index];
  const next = SENTENCES[index + 1];
  const until = next ? next.at - WORDS_MS.out : HOLD_MS;
  return {
    warm: band(ms, 500, 6_500, HOLD_MS - 500, FALL_MS),
    ...(sentence && {
      sentence: {
        key: sentence.key,
        alpha: band(ms, sentence.at, WORDS_MS.in, until, WORDS_MS.out),
      },
    }),
    busy: band(ms, 0, 500, END_MS - KEYS_MS, KEYS_MS),
  };
}

/** A key breaks the scene off only while it lasts: later the warmth is on its way out anyway. */
export const handsHeld = ({ ms, left }: Hands): boolean => left === undefined && ms < HOLD_MS;

export const handsOver = ({ ms, left }: Hands): boolean =>
  ms >= (left === undefined ? END_MS : left + FALL_MS);

/** Without motion the scene is a few still pictures, one for every sentence. */
export function nextStill(ms: number): number {
  const sentence = SENTENCES.find(({ at }) => at + WORDS_MS.in > ms);
  return sentence ? sentence.at + WORDS_MS.in : ms < HOLD_MS ? HOLD_MS : END_MS;
}

/** The words in the middle of the lower edge of the map, where the caption was. */
export function drawHandsWords(term: Terminal, area: Rect, words: string, alpha: number): void {
  if (alpha <= 0) {
    return;
  }
  // On a narrow map the lines are about as long as each other: no word is left alone.
  let width = area.width - 4;
  const count = wrapText(words, width).length;
  while (count > 1 && wrapText(words, width - 1).length === count) {
    width -= 1;
  }
  const lines = wrapText(words, width);
  lines.forEach((line, index) => {
    const letters = [...` ${line} `];
    const x = area.x + Math.floor((area.width - letters.length) / 2);
    const y = area.y + area.height - lines.length + index;
    letters.forEach((ch, col) => term.put(x + col, y, ch, "warmLight", "background", alpha));
  });
}

/** The light of the fire grows up to the edges of the window, over the panels too. */
export function drawWarmth(term: Terminal, fire: CellPosition, warm: number, ms: number): void {
  const breath = 0.93 + 0.07 * Math.sin(ms / 1_300);
  // A cell is about twice as high as it is wide.
  const away = (x: number, y: number) => Math.hypot((x - fire.x) * 0.55, y - fire.y);
  const farthest = Math.max(
    ...[0, term.cols - 1].flatMap((x) => [0, term.rows - 1].map((y) => away(x, y))),
  );
  const reach = 3 + warm * Math.max(REACH, (REACH + farthest) / 2);
  for (let y = 0; y < term.rows; y += 1) {
    for (let x = 0; x < term.cols; x += 1) {
      const part = Math.max(0, 1 - away(x, y) / reach);
      // In small steps, so that a cell is painted anew only when its color changes.
      const opacity = Math.round((part * part * GLOW * breath + HAZE) * warm * 250) / 250;
      if (opacity > 0) {
        term.tint({ x, y, width: 1, height: 1 }, [{ color: "handsGlow", opacity }]);
      }
    }
  }
}
