import type { CreatureTemplate } from "../../../sim/templates";
import { shopHours } from "../../calendar";

const tradeGuard = {
  body: "body.human",
  nameKey: "creature.tradeGuard.name",
  brain: "brain.tradeGuard",
  talker: "dialog.tradeGuard",
  speed: 120,
  sightRadius: 12,
  maxHp: 150,
  xp: 85,
  blood: { color: "blood.red" },
  stats: { strength: 10, dexterity: 10, intelligence: 6, armor: 6 },
  naturalWeapon: { dice: [2, 5], verbKey: "verb.hit" },
  startingItems: [
    { templateId: "item.sawnOff", count: 1, loaded: 2 },
    { templateId: "item.shell", count: 6 },
    { templateId: "item.medkit", count: 1 },
  ],
  glyph: { ch: "g" },
} as const satisfies Omit<CreatureTemplate, "id" | "faction">;

export const creatures = {
  "creature.settlementGuard": {
    ...tradeGuard,
    id: "creature.settlementGuard",
    npcGroup: { id: "settlement.shop", rank: 1, postRadius: 1, protects: true },
    faction: "faction.settlers",
  },
  "creature.scrapGuard": {
    ...tradeGuard,
    id: "creature.scrapGuard",
    npcGroup: { id: "wastes.shop", rank: 1, postRadius: 1, protects: true },
    faction: "faction.scrappers",
  },
} as const;

export const names = {
  "creature.tradeGuard.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Охранник",
      gen: "охранника",
      dat: "охраннику",
      acc: "охранника",
      ins: "охранником",
      prep: "охраннике",
    },
  },
} as const;

export const schedules = {
  "schedule.guard": [
    { ...shopHours, place: { zone: "shopWatch" }, activity: "guard" },
    { from: shopHours.to, to: shopHours.from, place: { zone: "nightWatch" }, activity: "guard" },
  ],
} as const;
