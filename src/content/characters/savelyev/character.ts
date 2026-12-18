import { person } from "../person";

export const creatures = {
  "creature.lodger": {
    ...person,
    id: "creature.lodger",
    nameKey: "creature.lodger.name",
    brain: "brain.townsfolk",
    glyph: { ch: "l" },
  },
} as const;

export const names = {
  "creature.lodger.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Савельев",
      acc: "Савельева",
      gen: "Савельева",
      dat: "Савельеву",
      ins: "Савельевым",
      prep: "Савельеве",
    },
  },
} as const;

export const schedules = {
  "schedule.lodger": [
    { from: 5 * 60, to: 22 * 60, place: { zone: "lodgerWork" }, activity: "work" },
    {
      from: 22 * 60,
      to: 5 * 60,
      location: "location.wastes",
      place: { zone: "lodgerShelter" },
      activity: "sleep",
    },
  ],
} as const;
