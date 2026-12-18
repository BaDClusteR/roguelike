import { person } from "./declension";

/** The duty officers whose notes tell the two found stories. */
export const dutyNames = [
  {
    first: ["trace.name.ilya", "trace.name.pavel", "trace.name.anton"],
    last: ["trace.surname.rybin", "trace.surname.savin", "trace.surname.volkov"],
  },
  {
    first: ["trace.name.nina", "trace.name.vera", "trace.name.lida"],
    last: ["trace.surname.rybina", "trace.surname.savina", "trace.surname.volkova"],
  },
] as const;

export const dutyNouns = {
  "trace.name.ilya": person("masculine", "Илья", "Ильи", "Илье", "Илью", "Ильёй", "Илье"),
  "trace.name.pavel": person("masculine", "Павел", "Павла", "Павлу", "Павла", "Павлом", "Павле"),
  "trace.name.anton": person(
    "masculine",
    "Антон",
    "Антона",
    "Антону",
    "Антона",
    "Антоном",
    "Антоне",
  ),
  "trace.name.nina": person("feminine", "Нина", "Нины", "Нине", "Нину", "Ниной", "Нине"),
  "trace.name.vera": person("feminine", "Вера", "Веры", "Вере", "Веру", "Верой", "Вере"),
  "trace.name.lida": person("feminine", "Лида", "Лиды", "Лиде", "Лиду", "Лидой", "Лиде"),
  "trace.surname.rybin": person(
    "masculine",
    "Рыбин",
    "Рыбина",
    "Рыбину",
    "Рыбина",
    "Рыбиным",
    "Рыбине",
  ),
  "trace.surname.savin": person(
    "masculine",
    "Савин",
    "Савина",
    "Савину",
    "Савина",
    "Савиным",
    "Савине",
  ),
  "trace.surname.volkov": person(
    "masculine",
    "Волков",
    "Волкова",
    "Волкову",
    "Волкова",
    "Волковым",
    "Волкове",
  ),
  "trace.surname.rybina": person(
    "feminine",
    "Рыбина",
    "Рыбиной",
    "Рыбиной",
    "Рыбину",
    "Рыбиной",
    "Рыбиной",
  ),
  "trace.surname.savina": person(
    "feminine",
    "Савина",
    "Савиной",
    "Савиной",
    "Савину",
    "Савиной",
    "Савиной",
  ),
  "trace.surname.volkova": person(
    "feminine",
    "Волкова",
    "Волковой",
    "Волковой",
    "Волкову",
    "Волковой",
    "Волковой",
  ),
} as const;
