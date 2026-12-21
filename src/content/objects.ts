import type { ContentRegistry } from "../sim/templates";

export const basementTags = {
  guard: "lab.guard",
  entrance: "lab.entrance",
  gates: "lab.gates",
} as const;

export const objects = {
  "object.explosiveBarrel": {
    nameKey: "object.explosiveBarrel.name",
    glyph: { ch: "O", fg: "warn" },
    pushStrength: 6,
    explosive: {
      hp: 6,
      blast: {
        radius: 3,
        damage: 19,
        force: 21,
        edgePercent: 72,
        terrainDamage: 16,
        stagger: true,
      },
    },
    do: [],
  },
  "object.bed": {
    nameKey: "object.bed.name",
    glyph: { ch: "≡", fg: "item" },
    bed: true,
    do: [],
  },
  "object.labKeyDoor": {
    nameKey: "object.labKeyDoor.name",
    deniedKey: "script.basement.keyRequired",
    if: { type: "hasItem", item: "item.labKey" },
    do: [
      { type: "setDoor", tag: basementTags.entrance, open: true },
      { type: "message", textKey: "script.basement.doorUnlocked" },
    ],
  },
  "object.labLever": {
    nameKey: "object.labLever.name",
    glyph: { ch: "/", fg: "psi" },
    lever: true,
    deniedKey: "script.basement.leverUsed",
    if: { type: "not", of: { type: "flag", key: "basement.lever", equals: true } },
    do: [
      { type: "setDoor", tag: basementTags.gates, open: true },
      { type: "setFlag", key: "basement.lever", value: true },
      { type: "message", textKey: "script.basement.gatesOpened" },
    ],
  },
  "object.labChest": {
    nameKey: "object.labChest.name",
    glyph: { ch: "□", fg: "item" },
    deniedKey: "script.basement.chestEmpty",
    if: { type: "not", of: { type: "flag", key: "basement.chest", equals: true } },
    do: [
      { type: "giveItem", item: "item.medkit" },
      { type: "giveXp", amount: 35 },
      { type: "setFlag", key: "basement.chest", value: true },
      { type: "message", textKey: "script.basement.chestOpened" },
    ],
  },
} as const satisfies NonNullable<ContentRegistry["objects"]>;
