import { person } from "../person";

export const creatures = {
  "creature.settler": {
    ...person,
    id: "creature.settler",
    nameKey: "creature.settler.name",
    talker: "dialog.settler",
    glyph: { ch: "s" },
  },
} as const;

export const names = {
  "creature.settler.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Поселенец",
      gen: "поселенца",
      dat: "поселенцу",
      acc: "поселенца",
      ins: "поселенцем",
      prep: "поселенце",
    },
  },
} as const;

export const schedules = {
  "schedule.settler": [
    { from: 6 * 60, to: 22 * 60, place: { zone: "settlerSquare" }, activity: "wander" },
    { from: 22 * 60, to: 6 * 60, place: { zone: "settlerHome" }, activity: "sleep" },
  ],
} as const;
