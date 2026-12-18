import { person } from "../person";

export const creatures = {
  "creature.technician": {
    ...person,
    id: "creature.technician",
    nameKey: "creature.technician.name",
    talker: "dialog.technician",
    brain: "brain.townsfolk",
    glyph: { ch: "t" },
  },
} as const;

export const names = {
  "creature.technician.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Техник",
      gen: "техника",
      dat: "технику",
      acc: "техника",
      ins: "техником",
      prep: "технике",
    },
  },
} as const;
