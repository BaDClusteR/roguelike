import { person } from "../person";

export const creatures = {
  "creature.guardGleb": {
    ...person,
    id: "creature.guardGleb",
    nameKey: "creature.guardGleb.name",
    talker: "dialog.guardGleb",
    brain: "brain.companionTechnician",
    maxHp: 16,
    glyph: { ch: "Г" },
  },
} as const;

export const names = {
  "creature.guardGleb.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: { nom: "Глеб", gen: "Глеба", dat: "Глебу", acc: "Глеба", ins: "Глебом", prep: "Глебе" },
  },
} as const;
