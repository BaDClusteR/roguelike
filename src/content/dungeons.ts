import type { ContentRegistry } from "../sim/templates";
import type { TerminalId } from "../sim/terminal/types";
import type { DungeonDefinition, GenerationTheme } from "../sim/world/generators/dungeon";
import type { LocationExit } from "../sim/world/world";
import { lightTiles } from "./lighting";

const controlName = "terminal.facility.name";
const maintenanceTag = "facility.maintenance";
const labDepths = [1, 2, 3, 4] as const;

const cache = { wall: 4, item: "item.medkit" } as const;
const supplies = [
  { id: "item.bandage", cost: 1, count: 1, weight: 5, roles: ["infirmary"] },
  { id: "item.medkit", cost: 3, count: 1, weight: 2, minDepth: 2, roles: ["infirmary"] },
  { id: "item.ammo", cost: 1, count: 2, weight: 3, ammo: true, roles: ["armory", "guard"] },
] as const;
const rooms = [
  { role: "storage", plan: ["......", ".B..T.", "......", "..L...", "......"] },
  { role: "server", plan: [".......", ".T.#.L.", ".......", ".#.....", "......."] },
  { role: "cells", plan: ["......", "..#...", ".T....", "...#L.", "......"] },
  { role: "surgery", plan: [".....", ".T.L.", "..#..", ".....", ".....", "....."] },
] as const;
const shipRooms = [
  { role: "storage", plan: [".......", ".B...T.", ".......", "..L....", "......."] },
  { role: "bridge", plan: ["......", ".T..L.", "...#..", ".#....", "......"] },
  { role: "engineering", plan: [".....", ".T.B.", "..#..", "..L..", ".....", "....."] },
] as const;
const fixtures = {
  barrel: "object.explosiveBarrel",
  lever: { id: "object.facilityLever", doorTag: maintenanceTag },
  cache,
  lootRoles: ["storage"],
} as const;

export const generationThemes = {
  sewer: {
    danger: { base: 7, perFloor: 0 },
    supplies: 3,
    ammo: 2,
    lootRoles: ["cache"],
    creatures: [
      { id: "creature.rat", weight: 5, cost: 1, roles: ["den"] },
      { id: "creature.cat", weight: 2, cost: 3 },
    ],
    loot: supplies,
  },
  research: {
    ...fixtures,
    rooms,
    terminal: ["terminal.facility.research.records", "terminal.facility.research.incident"],
    danger: { base: 7, perFloor: 3 },
    supplies: 5,
    ammo: 4,
    creatures: [
      { id: "creature.rat", weight: 3, cost: 1 },
      { id: "creature.facilityCyborg", weight: 5, cost: 4, guard: true, roles: ["guard"] },
      { id: "creature.mutant", weight: 3, cost: 3, minDepth: 2 },
    ],
    boss: { id: "creature.heavyCyborg", cost: 6, minDepth: 4 },
    loot: [
      ...supplies,
      { id: "item.pistol", cost: 2, count: 1, weight: 2, roles: ["armory"], reserved: true },
      { id: "item.cannedFood", cost: 2, count: 1, weight: 2, roles: ["mess", "pantry"] },
    ],
  },
  ship: {
    ...fixtures,
    rooms: shipRooms,
    terminal: ["terminal.facility.ship.records", "terminal.facility.ship.incident"],
    danger: { base: 9, perFloor: 0 },
    supplies: 5,
    ammo: 4,
    creatures: [
      { id: "creature.cat", weight: 3, cost: 2 },
      { id: "creature.facilityCyborg", weight: 5, cost: 4, guard: true },
    ],
    loot: supplies,
  },
} as const satisfies Record<string, GenerationTheme>;

export const facilityLever = {
  nameKey: "object.facilityLever.name",
  glyph: { ch: "/", fg: "psi" },
  do: [{ type: "setDoor", tag: maintenanceTag, open: true }],
} as const satisfies NonNullable<ContentRegistry["objects"]>["object.facilityLever"];

const profiles = [
  ...labDepths.map((depth) => ({
    name: `research.${depth}`,
    theme: "research",
  })),
  { name: "ship", theme: "ship" },
] as const;

const mailKinds = ["records", "incident"] as const;
function terminalId(name: string, kind: (typeof mailKinds)[number]): TerminalId {
  return `terminal.facility.${name}.${kind}`;
}
function code(name: string) {
  return {
    key: `facility.${name}.code`,
    terminals: mailKinds.map((kind) => terminalId(`${name}.access`, kind)),
  };
}

export const facilityCodes = Object.fromEntries(
  profiles.map(({ name }) => [code(name).key, { length: 4 }]),
);
export const facilityTerminals: NonNullable<ContentRegistry["terminals"]> = Object.fromEntries([
  ...profiles.flatMap(({ name, theme }) =>
    mailKinds.map(
      (kind) =>
        [
          terminalId(`${name}.access`, kind),
          {
            nameKey: controlName,
            durability: 5,
            mail: [
              {
                id: "access",
                senderKey: "terminal.facility.access.sender",
                subjectKey: "terminal.facility.access.subject",
                textKey: "terminal.facility.access.body",
                date: { year: 2147, month: 7, day: 18, hour: 10, minute: 18 },
                params: { code: { kind: "code", key: code(name).key } },
              },
              loreMail(theme, kind),
            ],
            actions: [],
          },
        ] as const,
    ),
  ),
  ...["research", "ship"].flatMap((theme) =>
    mailKinds.map(
      (kind) =>
        [
          terminalId(theme, kind),
          { nameKey: controlName, durability: 5, mail: [loreMail(theme, kind)], actions: [] },
        ] as const,
    ),
  ),
]);

function loreMail(theme: string, kind: (typeof mailKinds)[number]) {
  const key = `terminal.facility.${theme}.${kind}`;
  return {
    id: kind,
    senderKey: `${key}.sender`,
    subjectKey: `${key}.subject`,
    textKey: `${key}.body`,
    date: { year: 2147, month: 7, day: 17, hour: 21, minute: 12 },
  };
}

const facility = {
  kind: "facility",
  floor: 0,
  wall: 1,
  bedrock: 6,
  lamp: lightTiles.whiteLamp,
  door: { closedTile: 7, openTile: 8 },
  population: [],
} as const;
const facilityEntry = { x: 2, y: 3 };
const shipEntry = { x: 2, y: 15 };
const sewerEntry = { x: 1, y: 1 };
const labHeight = (depth: number) => 39 + depth * 8;
const labDown = (depth: number) => ({ x: 2, y: labHeight(depth) - 4 });
const labId = (depth: number) => `location.research.${depth}`;

export const generatedDungeons: readonly DungeonDefinition[] = [
  {
    id: "location.sewer",
    nameKey: "location.sewer.name",
    kind: "dungeon",
    lighting: "dark",
    entry: sewerEntry,
    source: {
      kind: "maze",
      theme: "sewer",
      width: 49,
      height: 33,
      depth: 1,
      floor: 0,
      wall: 6,
      passageWidth: 1,
      deadEndRemoval: 32,
      rooms: 6,
      door: facility.door,
      population: [],
    },
    exits: [],
  },
  ...labDepths.map((depth): DungeonDefinition => {
    const exits: LocationExit[] = [];
    if (depth > 1) {
      exits.push({
        kind: "up",
        position: facilityEntry,
        destination: labId(depth - 1),
        arrival: labDown(depth - 1),
      });
    }
    if (depth < labDepths.length) {
      exits.push({
        kind: "down",
        position: labDown(depth),
        destination: labId(depth + 1),
        arrival: facilityEntry,
      });
    }
    return {
      id: labId(depth),
      nameKey: `${labId(depth)}.name`,
      kind: "dungeon",
      lighting: "dark",
      entry: facilityEntry,
      source: {
        ...facility,
        layout: "laboratory",
        theme: "research",
        depth,
        width: 43 + depth * 6,
        height: labHeight(depth),
        code: code(`research.${depth}`),
      },
      exits,
    };
  }),
  {
    id: "location.ship",
    nameKey: "location.ship.name",
    kind: "dungeon",
    lighting: "dark",
    entry: shipEntry,
    source: {
      ...facility,
      layout: "ship",
      theme: "ship",
      depth: 1,
      width: 63,
      height: 31,
      code: code("ship"),
    },
    exits: [],
  },
];

export const dungeonSites = [
  {
    id: "site.sewer",
    kind: "cave",
    location: "location.sewer",
    population: 0,
    near: { x: 20, y: 7 },
    exit: sewerEntry,
    land: "hill",
  },
  {
    id: "site.research",
    kind: "laboratory",
    location: "location.research.1",
    population: 0,
    near: { x: 36, y: 17 },
    exit: facilityEntry,
    land: "hill",
  },
  {
    id: "site.ship",
    kind: "ruins",
    location: "location.ship",
    population: 0,
    near: { x: 32, y: 5 },
    exit: shipEntry,
    land: "ruins",
  },
] as const;
