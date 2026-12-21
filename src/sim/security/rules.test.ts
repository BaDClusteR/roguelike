import { expect, it } from "vitest";
import { createRngState, Rng } from "../core/rng";
import {
  alarmLimit,
  choosePassword,
  createDump,
  DUMP_SIZE,
  freshSnapshot,
  shownText,
  validBlock,
  washBlock,
} from "./dump";

const hackWords = {
  themes: [
    { hintKey: "berry", words: ["АРБУЗ", "МАЛИНА", "КАЛИНА", "ЧЕРНИКА"] },
    { hintKey: "sky", words: ["ГРОЗА", "РАДУГА", "СИНИЦА", "ЖУРАВЛЬ"] },
    { hintKey: "away", words: ["ТОМСК", "МОСКВА", "ОДЕССА", "КАРПАТЫ"] },
  ],
  service: [
    "НАСОС",
    "АРХИВ",
    "ОШИБКА",
    "ПЕЧАТЬ",
    "ЖУРНАЛ",
    "СИСТЕМА",
    "ПРОПУСК",
    "КЛАПАН",
    "ТАЙМЕР",
    "ОЧЕРЕДЬ",
  ],
} as const;

const dice = (seed: string) => new Rng(createRngState(seed));

it("hides nine words behind wrong shifts, and the length alone never gives the password away", () => {
  for (let index = 0; index < 300; index += 1) {
    const rng = dice(`dump-${index}`);
    const { secret, hintKey } = choosePassword(hackWords, rng);
    const blocks = createDump(hackWords, secret, hintKey, rng);
    expect(blocks.every(validBlock)).toBe(true);
    const words = blocks.flatMap((block) => block.words.map(({ word }) => word));
    expect(new Set(words).size).toBe(9);
    expect(words.filter((word) => word === secret)).toHaveLength(1);
    expect(words.filter(({ length }) => length === secret.length).length).toBeGreaterThan(1);
    // The hint leaves only one word: the others are from the machine or from other hints.
    const theme = hackWords.themes.find((entry) => entry.hintKey === hintKey)!;
    expect(words.filter((word) => (theme.words as readonly string[]).includes(word))).toEqual([
      secret,
    ]);
    for (const block of blocks) {
      expect(block.dial).not.toBe(block.real);
      expect(block.text).toHaveLength(DUMP_SIZE);
      const turned = shownText({ ...block, dial: block.real });
      expect(turned).toBe(block.text);
      expect(block.words.some(({ word }) => shownText(block).includes(word))).toBe(false);
    }
  }
});

it("changes only rubbish in a new snapshot and fades only rubbish in a wash", () => {
  const rng = dice("snapshot");
  const { secret, hintKey } = choosePassword(hackWords, rng);
  const [block] = createDump(hackWords, secret, hintKey, rng);
  const fresh = freshSnapshot(block!, rng);
  const washed = washBlock(block!, rng);
  for (const { word, at } of block!.words) {
    expect(fresh.text.startsWith(word, at)).toBe(true);
    for (const next of [fresh, washed]) {
      expect(next.dead!.some((cell) => cell >= at && cell < at + word.length)).toBe(false);
    }
  }
  expect(fresh.dead!.length).toBeGreaterThan(30);
  expect(washed.dead!.length).toBeGreaterThan(fresh.dead!.length);
  expect(validBlock(fresh) && validBlock(washed)).toBe(true);
});

it("gives skilled hands more room for noise", () => {
  const profile = {
    alarm: 24,
    techniqueStep: 2,
    techniqueAlarm: 2,
    noise: { turn: 1, shot: 3, guess: 6 },
    ticks: { turn: 50, shot: 100, guess: 200 },
    lockoutTicks: 3000,
  };
  expect([0, 1, 2, 4, 5, 9].map((technique) => alarmLimit(profile, technique))).toEqual([
    24, 24, 26, 28, 28, 32,
  ]);
});
