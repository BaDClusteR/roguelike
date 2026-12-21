import type { Rng } from "../core/rng";
import { createRngState, deriveSeed, Rng as Dice } from "../core/rng";
import type { TerminalId } from "../terminal/types";
import type { HackBlock, HackDifficulty, HackWords } from "./types";

/*
 * Reading a dump of memory. Three blocks of letters, each turned along the alphabet by its own
 * shift. At the right shift three words come out of the rubbish of a block, and one of the nine
 * words is the password. Everything except the quiet looking makes noise.
 */

export const DUMP_WIDTH = 44;
export const DUMP_ROWS = 4;
export const DUMP_SIZE = DUMP_WIDTH * DUMP_ROWS;
export const DUMP_BLOCKS = 3;
export const DIAL_STEPS = 8;
export const LONGEST_WORD = 12;
const WORDS_IN_BLOCK = 3;
export const DUMP_LETTERS = "АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ";
const DIAL_LEAP = DUMP_LETTERS.length / DIAL_STEPS;
const RUBBISH = "0123456789.:;/+=<>#";

export function isDumpWord(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= LONGEST_WORD &&
    [...value].every((ch) => DUMP_LETTERS.includes(ch))
  );
}

const rubbish = (rng: Rng) =>
  rng.int(0, 99) < 72 ? rng.pick([...DUMP_LETTERS]) : rng.pick([...RUBBISH]);

/** The letters of a block as the screen shows them with the present shift. */
export function shownText({ text, dial, real }: HackBlock): string {
  const shift = (dial - real + DIAL_STEPS) * DIAL_LEAP;
  return [...text]
    .map((ch) => {
      const at = DUMP_LETTERS.indexOf(ch);
      return at < 0 ? ch : DUMP_LETTERS[(at + shift) % DUMP_LETTERS.length]!;
    })
    .join("");
}

/** Which password a terminal has in this world and what its owner would say about it. */
export function choosePassword(
  words: HackWords,
  rng: Rng,
): { readonly secret: string; readonly hintKey: string } {
  const { hintKey, words: own } = rng.pick(words.themes);
  return { secret: rng.pick(own), hintKey };
}

export function seededPassword(words: HackWords, seed: string, terminal: TerminalId) {
  return choosePassword(
    words,
    new Dice(createRngState(deriveSeed(seed, "terminal-password", terminal))),
  );
}

export function createDump(
  words: HackWords,
  secret: string,
  hintKey: string,
  rng: Rng,
): readonly HackBlock[] {
  const others = [
    ...words.themes.filter((theme) => theme.hintKey !== hintKey).flatMap((theme) => theme.words),
    ...words.service,
  ];
  // Two more words of the same length: the length alone must not give the password away.
  const twins = rng.shuffle(others.filter(({ length }) => length === secret.length)).slice(0, 2);
  const rest = rng
    .shuffle(words.service.filter((word) => !twins.includes(word)))
    .slice(0, DUMP_BLOCKS * WORDS_IN_BLOCK - 1 - twins.length);
  const mixed = rng.shuffle([secret, ...twins, ...rest]);
  return Array.from({ length: DUMP_BLOCKS }, (_, index) => {
    const letters = Array.from({ length: DUMP_SIZE }, () => rubbish(rng));
    const rows = rng.shuffle(Array.from({ length: DUMP_ROWS }, (_, row) => row));
    const own = mixed.slice(index * WORDS_IN_BLOCK, (index + 1) * WORDS_IN_BLOCK);
    const placed = own.map((word, order) => {
      const at = rows[order]! * DUMP_WIDTH + rng.int(0, DUMP_WIDTH - word.length);
      letters.splice(at, word.length, ...word);
      return { word, at };
    });
    const real = rng.int(0, DIAL_STEPS - 1);
    return {
      text: letters.join(""),
      words: placed,
      real,
      // Never right from the start.
      dial: (real + rng.int(1, DIAL_STEPS - 1)) % DIAL_STEPS,
    };
  });
}

const wordCells = ({ words }: HackBlock) =>
  new Set(words.flatMap(({ word, at }) => [...word].map((_, offset) => at + offset)));

/** Another snapshot of the memory: what has changed is rubbish, and it fades. */
export function freshSnapshot(block: HackBlock, rng: Rng): HackBlock {
  const kept = wordCells(block);
  const dead = new Set(block.dead);
  const text = [...block.text].map((ch, index) => {
    if (kept.has(index) || rng.int(0, 99) >= 45) {
      return ch;
    }
    dead.add(index);
    return rubbish(rng);
  });
  return { ...block, text: text.join(""), dead: [...dead].sort((a, b) => a - b) };
}

/** Most of the rubbish of one block fades at once. */
export function washBlock(block: HackBlock, rng: Rng): HackBlock {
  const kept = wordCells(block);
  const dead = new Set(block.dead);
  for (let index = 0; index < block.text.length; index += 1) {
    if (!kept.has(index) && rng.int(0, 99) < 80) {
      dead.add(index);
    }
  }
  return { ...block, dead: [...dead].sort((a, b) => a - b) };
}

/** How much noise the terminal forgives: skilled hands are quieter. */
export function alarmLimit(profile: HackDifficulty, technique: number): number {
  return (
    profile.alarm +
    Math.floor(Math.max(0, technique) / profile.techniqueStep) * profile.techniqueAlarm
  );
}

export function validBlock(value: unknown): value is HackBlock {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { text, words, real, dial, dead } = value as Record<string, unknown>;
  const step = (entry: unknown) =>
    Number.isInteger(entry) && Number(entry) >= 0 && Number(entry) < DIAL_STEPS;
  return (
    typeof text === "string" &&
    text.length === DUMP_SIZE &&
    [...text].every((ch) => DUMP_LETTERS.includes(ch) || RUBBISH.includes(ch)) &&
    step(real) &&
    step(dial) &&
    Array.isArray(words) &&
    words.length <= WORDS_IN_BLOCK &&
    words.every(
      (entry: { word?: unknown; at?: unknown } | null) =>
        isDumpWord(entry?.word) &&
        Number.isInteger(entry.at) &&
        text.startsWith(entry.word, Number(entry.at)),
    ) &&
    (dead === undefined ||
      (Array.isArray(dead) &&
        dead.every(
          (index: unknown, order) =>
            Number.isInteger(index) &&
            Number(index) >= 0 &&
            Number(index) < DUMP_SIZE &&
            (order === 0 || Number(index) > Number(dead[order - 1])),
        )))
  );
}
