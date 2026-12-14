import { researchTraces, shipTraces } from "./traces";
import type {
  FacilityTemplate,
  FacilityZone,
  FurnitureRule,
  RoomRole,
} from "../sim/world/facility";
import type { ContentRegistry } from "../sim/templates";

const locker: FurnitureRule = { tile: 21, at: "wall", count: 3, perArea: 8 };
const table: FurnitureRule = { tile: 22, at: "center", count: 1 };
const bed: FurnitureRule = { object: "object.bed", at: "corner", count: 3, perArea: 7 };
const console: FurnitureRule = { object: "object.facilityConsole", at: "wall", count: 1 };
const tank: FurnitureRule = { object: "object.facilityTank", at: "corner", count: 2, perArea: 10 };

function role(
  id: string,
  furniture: readonly FurnitureRule[],
  options: Partial<RoomRole> = {},
): RoomRole {
  return {
    nameKey: `facility.room.${id}`,
    descriptionKey: `facility.room.${id}.description`,
    requires: { room: true, minArea: 12 },
    ...options,
    furniture,
  };
}

export const roomRoles: Readonly<Record<string, RoomRole>> = {
  empty: { nameKey: "facility.room.empty" },
  guard: role("guard", [table, locker], {
    prefers: { nearEntry: 3, gate: 16 },
    relax: ["minArea", "room"],
  }),
  armory: role("armory", [locker], {
    prefers: { nearEntry: 1, nearRole: "guard" },
    relax: ["minArea", "room"],
  }),
  cabin: role("cabin", [bed, locker], {
    requires: { room: true, minArea: 12 },
    relax: ["minArea"],
    remarks: { chance: 50, keys: ["facility.remark.cabin", "facility.remark.cabin2"] },
  }),
  lockerRoom: role("lockerRoom", [{ ...locker, count: 8, perArea: 4 }]),
  serviceLockerRoom: role("serviceLockerRoom", []),
  washroomMen: role("washroomMen", []),
  washroomWomen: role("washroomWomen", []),
  washroomStall: role("washroomStall", []),
  mess: role("mess", [table, locker]),
  washroom: role("washroom", [tank]),
  infirmary: role("infirmary", [bed, locker], { prefers: { template: "surgery" } }),
  office: role("office", [table, console]),
  laboratory: role("laboratory", [table, tank], { prefers: { template: "surgery" } }),
  server: role("server", [console, locker], { prefers: { template: "server" } }),
  storage: role("storage", [locker], { prefers: { template: "storage" } }),
  pantry: role("pantry", [locker]),
  cells: role("cells", [bed], { prefers: { template: "cells" } }),
  generator: role("generator", [tank, console], {
    requires: { room: true, minArea: 18 },
    prefers: { deep: 2, template: "engineering" },
    relax: ["minArea", "room"],
    remarks: { chance: 100, keys: ["facility.remark.generator"] },
  }),
  switchboard: role("switchboard", [console], { relax: ["minArea", "room"] }),
  ventilation: role("ventilation", [tank]),
  bridge: role("bridge", [console, table], {
    prefers: { template: "bridge" },
    relax: ["minArea", "room"],
  }),
  hold: role("hold", [locker, tank], { prefers: { template: "storage" } }),
  den: {
    nameKey: "facility.room.den",
    descriptionKey: "facility.room.den.description",
    requires: { deadEnd: true },
  },
  cache: {
    nameKey: "facility.room.cache",
    descriptionKey: "facility.room.cache.description",
    requires: { deadEnd: true },
  },
  flooded: {
    nameKey: "facility.room.flooded",
    descriptionKey: "facility.room.flooded.description",
    requires: { minArea: 7 },
    furniture: [{ tile: 23, at: "center", count: 7, perArea: 5 }],
  },
};

function zone(id: string, area: number, mandatory: string[], roles: string[]): FacilityZone {
  return {
    id,
    area,
    mandatory,
    roles: roles.map((id, index) => ({
      id,
      weight: roles.length + 3 - index,
      ...(index > 1 ? { max: 2 } : {}),
    })),
  };
}

const security = zone(
  "security",
  22,
  ["guard", "armory", "switchboard"],
  ["guard", "storage", "armory", "office"],
);
const living = zone(
  "living",
  26,
  ["switchboard", "cabin"],
  ["cabin", "mess", "washroom", "infirmary", "pantry"],
);
const work = zone(
  "work",
  30,
  ["switchboard"],
  ["laboratory", "server", "storage", "office", "cells"],
);
const technical = zone("technical", 22, ["generator"], ["switchboard", "storage", "ventilation"]);
export const deepResearchZones = [living, work, technical];
export const containmentResearchZones = [
  living,
  zone(
    "containment",
    34,
    ["cells", "laboratory", "switchboard"],
    ["cells", "laboratory", "server"],
  ),
  work,
  technical,
];
const devices = {
  switch: "object.facilitySwitch",
  schematic: "object.facilitySchematic",
  generatorRole: "generator",
  switchboardRole: "switchboard",
  fallback: "empty",
} as const;

export const facilities = [
  {
    ...devices,
    id: "research",
    traces: researchTraces,
    levels: [
      { id: "location.research.1", zones: [security, living, work, technical] },
      { id: "location.research.2", zones: [living, work, technical] },
      { id: "location.research.3", zones: [work, technical] },
      { id: "location.research.4", zones: [technical] },
    ],
    offPercent: 38,
    lift: { top: { x: 2, y: 5 }, bottom: { x: 2, y: 58 }, sealedRooms: 1, rewardPercent: 50 },
  },
  {
    ...devices,
    id: "ship",
    traces: shipTraces,
    levels: [
      {
        id: "location.ship",
        zones: [
          zone("deck", 40, ["bridge", "switchboard", "cabin"], ["bridge", "cabin", "mess"]),
          zone("cargo", 34, ["switchboard"], ["hold", "storage"]),
          technical,
        ],
      },
    ],
    offPercent: 33,
  },
  {
    id: "sewer",
    fallback: "empty",
    levels: [
      { id: "location.sewer", zones: [zone("natural", 100, [], ["den", "cache", "flooded"])] },
    ],
  },
  {
    id: "caves",
    fallback: "empty",
    levels: [1, 2, 3].map((depth) => ({
      id: `location.cave.${depth}`,
      zones: [zone("natural", 100, [], ["den", "cache", "flooded"])],
    })),
  },
] as const satisfies readonly FacilityTemplate[];

export const facilityObjects = {
  "object.roomLightSwitch": {
    nameKey: "facility.object.roomLightSwitch",
    glyph: { ch: "/", fg: "metal" },
    do: [],
  },
  "object.surveillanceCamera": {
    nameKey: "surveillance.camera",
    glyph: { ch: "◈", fg: "tech" },
    do: [],
  },
  "object.facilitySwitch": {
    nameKey: "facility.object.switch",
    glyph: { ch: "/", fg: "metal" },
    do: [],
  },
  "object.facilitySchematic": {
    nameKey: "facility.object.schematic",
    glyph: { ch: "☰", fg: "metal" },
    do: [],
  },
  "object.facilityTank": {
    nameKey: "facility.object.tank",
    glyph: { ch: "O", fg: "metal" },
    do: [],
  },
  "object.facilityConsole": {
    nameKey: "facility.object.console",
    glyph: { ch: "≡", fg: "metal" },
    do: [],
  },
  "object.facilityCrate": {
    nameKey: "facility.object.crate",
    glyph: { ch: "▣", fg: "metal" },
    pushStrength: 8,
    do: [],
  },
  "object.unusedLocker": {
    nameKey: "facility.object.unusedLocker",
    glyph: { ch: "▥", fg: "metal" },
    bump: true,
    if: { type: "flag", key: "facility.unusedLockerOpen", equals: true },
    deniedKey: "facility.object.unusedLockerLocked",
    do: [],
  },
  "object.facilityToilet": {
    nameKey: "facility.object.toilet",
    glyph: { ch: "♙", fg: "metal" },
    do: [],
  },
} as const satisfies ContentRegistry["objects"];

export const laboratoryTerrain = { caveIn: 26, boundary: 27 } as const;

export const furnitureTiles = [
  {
    id: "tile.facilityLocker",
    nameKey: "facility.object.locker",
    passable: false,
    transparent: true,
    glyph: { ch: "▥", fg: "metal" },
    destructible: { hp: 8, becomes: "tile.floor" },
  },
  {
    id: "tile.facilityTable",
    nameKey: "facility.object.table",
    passable: false,
    transparent: true,
    glyph: { ch: "═", fg: "metal" },
    destructible: { hp: 6, becomes: "tile.floor" },
  },
  {
    id: "tile.facilityWater",
    nameKey: "facility.object.water",
    passable: true,
    transparent: true,
    glyph: { ch: "~", fg: "regionWater" },
  },
  {
    id: "tile.traceDebris",
    nameKey: "trace.tile.debris",
    passable: true,
    transparent: true,
    glyph: { ch: ":", fg: "soot" },
    stainSurface: "floor",
  },
  {
    id: "tile.traceBarricade",
    nameKey: "trace.object.barricade",
    passable: false,
    transparent: false,
    glyph: { ch: "╳", fg: "metal" },
    destructible: { hp: 8, becomes: "tile.traceDebris" },
    stainSurface: "wall",
  },
  {
    id: "tile.caveIn",
    nameKey: "tile.caveIn.name",
    passable: false,
    transparent: false,
    glyph: { ch: "▒", fg: "wall" },
    destructible: { hp: 14, becomes: "tile.debris" },
    stainSurface: "wall",
  },
  {
    id: "tile.laboratoryBoundary",
    nameKey: "tile.laboratoryBoundary.name",
    passable: false,
    transparent: false,
    glyph: { ch: "█", fg: "wall" },
  },
] as const satisfies ContentRegistry["tiles"];
