import { person } from "../person";

export const creatures = {
  "creature.contact": {
    ...person,
    id: "creature.contact",
    nameKey: "creature.contact.name",
    talker: "dialog.contact",
    brain: "brain.townsfolk",
    glyph: { ch: "s" },
  },
} as const;

export const names = {
  "creature.contact.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Связной",
      gen: "связного",
      dat: "связному",
      acc: "связного",
      ins: "связным",
      prep: "связном",
    },
  },
} as const;
