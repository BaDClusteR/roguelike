import { person } from "../person";

export const creatures = {
  "creature.companionTechnician": {
    ...person,
    id: "creature.companionTechnician",
    nameKey: "creature.companionTechnician.name",
    talker: "dialog.companionTechnician",
    brain: "brain.companionTechnician",
    maxHp: 23,
    glyph: { ch: "И" },
  },
} as const;

export const names = {
  "creature.companionTechnician.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: { nom: "Илья", gen: "Ильи", dat: "Илье", acc: "Илью", ins: "Ильёй", prep: "Илье" },
  },
} as const;
