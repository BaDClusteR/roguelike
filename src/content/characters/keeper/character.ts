import type { PersonTemplate } from "../../../sim/templates";
import { person } from "../person";

export const creatures = {
  "creature.depotKeeper": {
    ...person,
    id: "creature.depotKeeper",
    nameKey: "creature.depotKeeper.name",
    talker: "dialog.depotKeeper",
    brain: "brain.townsfolk",
    glyph: { ch: "k" },
  },
} as const;

export const names = {
  "creature.depotKeeper.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Смотритель",
      gen: "смотрителя",
      dat: "смотрителю",
      acc: "смотрителя",
      ins: "смотрителем",
      prep: "смотрителе",
    },
  },
} as const;

/** What can be learned of him: one thing he says himself, one only Psi hears. */
export const acquaintance = {
  id: "person.keeper",
  nameKey: "person.keeper.name",
  jobKey: "person.keeper.job",
  placeKey: "person.keeper.place",
  face: { head: "long", hair: "grey", skin: "fair", clothing: "slate" },
  facts: {
    boxes: { textKey: "person.keeper.boxes" },
    door: { textKey: "person.keeper.door", psi: true },
  },
} as const satisfies PersonTemplate;

export const texts = {
  "person.keeper.name": "Смотритель",
  "person.keeper.job": "считает ящики на складе",
  "person.keeper.place": "Старый склад",
  "person.keeper.boxes": "Ящиков сорок. Ночью сорок один. Утром опять сорок.",
  "person.keeper.door": "Ждёт, что кто-то постучит изнутри. Не знает кто, но откроет.",
} as const;
