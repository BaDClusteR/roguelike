import { person } from "../person";

export const creatures = {
  "creature.companionFighter": {
    ...person,
    id: "creature.companionFighter",
    nameKey: "creature.companionFighter.name",
    talker: "dialog.companionFighter",
    brain: "brain.companionFighter",
    maxHp: 30,
    startingItems: [
      { templateId: "item.pistol", count: 1, loaded: 6 },
      { templateId: "item.ammo", count: 12 },
    ],
    glyph: { ch: "В" },
  },
} as const;

export const names = {
  "creature.companionFighter.name": {
    kind: "noun",
    gender: "feminine",
    animate: true,
    forms: { nom: "Вера", gen: "Веры", dat: "Вере", acc: "Веру", ins: "Верой", prep: "Вере" },
  },
} as const;
