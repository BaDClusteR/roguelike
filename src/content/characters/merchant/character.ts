import { shopHours } from "../../calendar";
import { person } from "../person";

export const creatures = {
  "creature.merchant": {
    ...person,
    id: "creature.merchant",
    nameKey: "creature.merchant.name",
    talker: "dialog.merchant",
    merchant: "merchant.settlement",
    npcGroup: { id: "settlement.shop", rank: 2, postRadius: 0, seeksProtection: true },
    brain: "brain.townsfolk",
    glyph: { ch: "t" },
  },
  "creature.scrapBuyer": {
    ...person,
    id: "creature.scrapBuyer",
    nameKey: "creature.scrapBuyer.name",
    faction: "faction.scrappers",
    talker: "dialog.merchant",
    merchant: "merchant.scrap",
    npcGroup: { id: "wastes.shop", rank: 2, postRadius: 0, seeksProtection: true },
    brain: "brain.townsfolk",
    glyph: { ch: "t" },
  },
} as const;

export const names = {
  "creature.merchant.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Торговец",
      gen: "торговца",
      dat: "торговцу",
      acc: "торговца",
      ins: "торговцем",
      prep: "торговце",
    },
  },
  "creature.scrapBuyer.name": {
    kind: "noun",
    gender: "masculine",
    animate: true,
    forms: {
      nom: "Скупщик",
      gen: "скупщика",
      dat: "скупщику",
      acc: "скупщика",
      ins: "скупщиком",
      prep: "скупщике",
    },
  },
} as const;

export const schedules = {
  "schedule.merchant": [
    {
      from: shopHours.from,
      to: shopHours.to - 1,
      place: { zone: "shopCounter" },
      activity: "work",
    },
    {
      from: shopHours.to - 1,
      to: shopHours.from,
      place: { zone: "merchantHome" },
      activity: "sleep",
    },
  ],
} as const;

/** What they buy and sell. */
export const merchants = {
  "merchant.settlement": {
    markup: 145,
    markdown: 60,
    wallet: 50,
    period: 360000,
    buys: ["misc", "melee", "ranged", "armor"],
    stock: [
      { item: "item.ammo", minimum: 2, maximum: 4 },
      { item: "item.shell", minimum: 1, maximum: 3 },
      { item: "item.medkit", minimum: 1, maximum: 2 },
      { item: "item.cannedFood", minimum: 2, maximum: 4 },
      { item: "item.knife", minimum: 1, maximum: 1 },
      { item: "item.pistol", minimum: 1, maximum: 1 },
      { item: "item.cleaningKit", minimum: 1, maximum: 2 },
    ],
  },
  "merchant.scrap": {
    markup: 185,
    markdown: 38,
    wallet: 28,
    period: 540000,
    buys: ["misc", "melee", "armor"],
    stock: [
      { item: "item.pipe", minimum: 1, maximum: 1 },
      { item: "item.cannedFood", minimum: 1, maximum: 2 },
      { item: "item.shell", minimum: 0, maximum: 2 },
    ],
  },
} as const;
