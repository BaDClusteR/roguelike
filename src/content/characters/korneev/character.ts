import { person } from "../person";

export const creatures = {
  "creature.witness": {
    ...person,
    id: "creature.witness",
    nameKey: "creature.witness.name",
    brain: "brain.townsfolk",
    glyph: { ch: "w" },
  },
} as const;

export const names = {
  "creature.witness.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Корнеев",
      acc: "Корнеева",
      gen: "Корнеева",
      dat: "Корнееву",
      ins: "Корнеевым",
      prep: "Корнееве",
    },
  },
} as const;
