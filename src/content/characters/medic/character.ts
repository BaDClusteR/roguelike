import { person } from "../person";

export const creatures = {
  "creature.medic": {
    ...person,
    id: "creature.medic",
    nameKey: "creature.medic.name",
    talker: "dialog.medic",
    brain: "brain.townsfolk",
    glyph: { ch: "m" },
  },
} as const;

export const names = {
  "creature.medic.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Фельдшер",
      gen: "фельдшера",
      dat: "фельдшеру",
      acc: "фельдшера",
      ins: "фельдшером",
      prep: "фельдшере",
    },
  },
} as const;
