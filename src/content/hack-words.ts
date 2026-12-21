import type { HackWords } from "../sim/security/types";

/**
 * What people choose for a password and what else lies in the memory of a terminal. Only capital
 * letters without Ё. The order matters: the seed picks by it, so new words go to the end.
 */
export const hackWords = {
  themes: [
    {
      hintKey: "hack.hint.food",
      words: ["АРБУЗ", "МАЛИНА", "ПРЯНИК", "ПОМИДОР", "ВАРЕНЬЕ", "КОТЛЕТА", "СМЕТАНА", "ПЕЛЬМЕНИ"],
    },
    {
      hintKey: "hack.hint.sky",
      words: ["ГРОЗА", "РАДУГА", "СИНИЦА", "МЕТЕЛЬ", "ЖУРАВЛЬ", "ЛАСТОЧКА", "ОБЛАКО"],
    },
    {
      hintKey: "hack.hint.dayOff",
      words: ["ПОХОД", "ДОМИНО", "ФУТБОЛ", "ХОККЕЙ", "ГИТАРА", "ШАХМАТЫ", "РЫБАЛКА", "ПЛАВАНИЕ"],
    },
    {
      hintKey: "hack.hint.away",
      words: ["МОСКВА", "ОДЕССА", "БАЙКАЛ", "КАРПАТЫ", "ИРКУТСК", "КАМЧАТКА"],
    },
  ],
  service: [
    "НАСОС",
    "АРХИВ",
    "ОШИБКА",
    "ПЕЧАТЬ",
    "ЖУРНАЛ",
    "КЛАПАН",
    "ТАЙМЕР",
    "СИСТЕМА",
    "ПРОПУСК",
    "ОЧЕРЕДЬ",
    "ДАВЛЕНИЕ",
  ],
} as const satisfies HackWords;

export const hackTexts = {
  "hack.hint.food": "что-то вкусное",
  "hack.hint.sky": "видно в небе",
  "hack.hint.dayOff": "чем занят в выходной",
  "hack.hint.away": "куда бы уехал",
} as const;
