import { person } from "../person";

/** People of the settlement who have no errands for the hero: they only say a word or two. */
const villager = {
  ...person,
  brain: "brain.townsfolk",
  barks: "dialog.chatter.villagers",
} as const;

export const creatures = {
  "creature.villagerOld": {
    ...villager,
    id: "creature.villagerOld",
    nameKey: "creature.villagerOld.name",
    glyph: { ch: "o" },
  },
  "creature.villagerStoveKeeper": {
    ...villager,
    id: "creature.villagerStoveKeeper",
    nameKey: "creature.villagerStoveKeeper.name",
    glyph: { ch: "p" },
  },
  "creature.villagerLamplighter": {
    ...villager,
    id: "creature.villagerLamplighter",
    nameKey: "creature.villagerLamplighter.name",
    glyph: { ch: "l" },
  },
  "creature.villagerLaundress": {
    ...villager,
    id: "creature.villagerLaundress",
    nameKey: "creature.villagerLaundress.name",
    glyph: { ch: "w" },
  },
} as const;

export const names = {
  "creature.villagerOld.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Старик",
      gen: "старика",
      dat: "старику",
      acc: "старика",
      ins: "стариком",
      prep: "старике",
    },
  },
  "creature.villagerStoveKeeper.name": {
    kind: "noun",
    gender: "feminine",
    animate: true,
    forms: {
      nom: "Печница",
      gen: "печницы",
      dat: "печнице",
      acc: "печницу",
      ins: "печницей",
      prep: "печнице",
    },
  },
  "creature.villagerLamplighter.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Ламповщик",
      gen: "ламповщика",
      dat: "ламповщику",
      acc: "ламповщика",
      ins: "ламповщиком",
      prep: "ламповщике",
    },
  },
  "creature.villagerLaundress.name": {
    kind: "noun",
    gender: "feminine",
    animate: true,
    forms: {
      nom: "Прачка",
      gen: "прачки",
      dat: "прачке",
      acc: "прачку",
      ins: "прачкой",
      prep: "прачке",
    },
  },
} as const;
