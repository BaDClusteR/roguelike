import { person } from "../person";

export const creatures = {
  "creature.traveler": {
    ...person,
    id: "creature.traveler",
    nameKey: "creature.traveler.name",
    talker: "dialog.traveler",
    glyph: { ch: "p" },
  },
} as const;

export const names = {
  "creature.traveler.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Путник",
      gen: "путника",
      dat: "путнику",
      acc: "путника",
      ins: "путником",
      prep: "путнике",
    },
    plural: { nom: "путники", gen: "путников" },
  },
} as const;
