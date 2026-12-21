import type { ContentRegistry } from "../sim/templates";
import type { TerminalId } from "../sim/terminal/types";
import type { DungeonDefinition, GenerationTheme } from "../sim/world/generators/dungeon";
import type { LocationExit } from "../sim/world/world";
import { containmentResearchZones, deepResearchZones, laboratoryTerrain } from "./facilities";
import { lightTiles } from "./lighting";
import { supportJobs } from "./traces";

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

const research = {
  ...fixtures,
  keypad: "lab",
  rooms,
  entryRoom: { role: "guard", plan: [".......", "..L....", ".......", "....L..", "......."] },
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
} as const satisfies GenerationTheme;
const rockBorder = 3;
const borderedTerrain = { ...laboratoryTerrain, rockBorder };
const researchWithDistantGuard = {
  ...research,
  laboratoryTerrain: { ...borderedTerrain, guardDistance: { min: 15, max: 50 } },
  roomRoleCaps: { armory: 1 },
} as const satisfies GenerationTheme;

const researchWithContainmentBreach = {
  ...researchWithDistantGuard,
  containmentAftermath: {
    technicians: { min: 24, max: 40 },
    guards: { min: 5, max: 10 },
    mutants: 10,
  },
  containment: {
    rooms: ["cells", "laboratory", "server"],
    technician: "creature.labTechnician",
    guard: "creature.containmentGuard",
    crew: { min: 30, max: 50 },
    staffZones: ["living", "work"],
    technicalZone: "technical",
    guardPost: "guard",
    patrols: 5,
    sentries: 5,
    intruder: { id: "creature.mutant", cost: 3 },
    shooter: "creature.containmentShooter",
    influx: { min: 30, max: 40, waveSize: 5, waveInterval: 7, armedEvery: 4 },
    scavenger: { id: "creature.rat", cost: 1 },
    report: "containmentAlarm",
    alarmBlast: { radius: 2, damage: 4, force: 0, edgePercent: 65, terrainDamage: 0 },
  },
} as const satisfies GenerationTheme;

const serviceAmenities = {
  compactRole: "switchboard",
  staffRoom: "lockerRoom",
  lockerTile: 21,
  storageRole: "storage",
  crate: "object.facilityCrate",
} as const;
const laboratoryAmenities = {
  ...serviceAmenities,
  locker: "object.staffLocker",
  unusedLocker: "object.unusedLocker",
  toilets: {
    men: "washroomMen",
    women: "washroomWomen",
    stall: "washroomStall",
    fixture: "object.facilityToilet",
    generic: "washroom",
  },
  terminalRoles: ["office", "laboratory", "server", "guard"],
  diningRole: "mess",
  shift: {
    technicianJobs: ["junior", "researcher", "senior", "lead", "chemist", "engineer", "medic"].map(
      (job) => `trace.shift.job.${job}`,
    ),
    guardJobs: [1, 2, 3, 4].map((depth) => `trace.shift.guard.${depth}`),
    guardRoom: "guard",
    keepsakes: ["item.bandage", "item.cannedFood", "item.ammo", "item.dutyPda"],
    remains: "object.staffRemains",
  },
} as const;

const shiftRooms = {
  ...researchWithDistantGuard,
  laboratoryLayout: "roomMazes",
  laboratoryAmenities,
  containment: researchWithContainmentBreach.containment,
  containmentAftermath: {
    technicians: { min: 8, max: 13 },
    guards: { min: 3, max: 5 },
    mutants: 0,
    breaches: false,
  },
  roomRoleCaps: { ...researchWithDistantGuard.roomRoleCaps, switchboard: 1 },
} as const satisfies GenerationTheme;
const maintenance = {
  laboratorySize: { min: 100, max: 120 },
  facilityZones: { 4: deepResearchZones },
  laboratoryAmenities: {
    ...laboratoryAmenities,
    shift: {
      ...laboratoryAmenities.shift,
      support: {
        room: "serviceLockerRoom",
        zone: "technical",
        researchZone: "work",
        jobs: supportJobs,
      },
      mutantPercent: 8,
    },
  },
} as const;

const security = {
  journal: "terminal.incidentJournal",
  monitor: "terminal.surveillance",
  camera: "object.surveillanceCamera",
  doorCircuit: "securityPost",
  lockerLoot: [
    { item: "item.ammo", chance: 55, count: 5 },
    { item: "item.baton", chance: 32 },
    { item: "item.pistol", chance: 7 },
    { item: "item.helmet", chance: 8 },
    { item: "item.vest", chance: 6 },
  ],
} as const;

const incidentShift = { ...maintenance.laboratoryAmenities.shift, narrative: true } as const;
const supervisedFacility = {
  ...shiftRooms,
  ...maintenance,
  entryRoom: {
    role: "guard",
    plan: [".........", ".........", "....L....", ".........", "........."],
  },
  roomRoleCaps: { ...shiftRooms.roomRoleCaps, guard: 1 },
  laboratoryAmenities: {
    ...maintenance.laboratoryAmenities,
    shift: { ...incidentShift, security },
  },
} as const satisfies GenerationTheme;
const interconnectedFacility = {
  badgeLocks: {
    roles: [
      "office",
      "laboratory",
      "guard",
      "server",
      "storage",
      "infirmary",
      "armory",
      "surgery",
      "generator",
    ],
    bonus: 75,
    rewards: ["item.medkit", "item.helmet", "item.vest"],
  },
  ...supervisedFacility,
  facilityZones: { 3: containmentResearchZones, 4: deepResearchZones },
  containmentAftermath: { ...shiftRooms.containmentAftermath, mutants: 3 },
  laboratoryAmenities: {
    ...supervisedFacility.laboratoryAmenities,
    lightSwitch: "object.roomLightSwitch",
  },
} as const satisfies GenerationTheme;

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
  // Saved world definitions keep their theme so their generated room IDs remain stable.
  research,
  researchWithCaveIns: { ...research, laboratoryTerrain },
  researchWithRockBorder: {
    ...research,
    laboratoryTerrain: borderedTerrain,
  },
  researchWithDistantGuard,
  researchWithContainmentBreach,
  researchWithRoomMazes: { ...researchWithDistantGuard, laboratoryLayout: "roomMazes" },
  researchWithRoomMazesBreach: { ...researchWithContainmentBreach, laboratoryLayout: "roomMazes" },
  researchWithServiceRooms: {
    ...researchWithDistantGuard,
    laboratoryLayout: "roomMazes",
    laboratoryAmenities: serviceAmenities,
    roomRoleCaps: { ...researchWithDistantGuard.roomRoleCaps, switchboard: 1 },
  },
  researchWithServiceRoomsBreach: {
    ...researchWithContainmentBreach,
    laboratoryLayout: "roomMazes",
    laboratoryAmenities: serviceAmenities,
    roomRoleCaps: { ...researchWithContainmentBreach.roomRoleCaps, switchboard: 1 },
  },
  researchWithShiftRooms: shiftRooms,
  researchWithShiftRoomsBreach: {
    ...researchWithContainmentBreach,
    laboratoryLayout: "roomMazes",
    laboratoryAmenities,
    roomRoleCaps: { ...researchWithContainmentBreach.roomRoleCaps, switchboard: 1 },
  },
  researchWithMaintenance: { ...shiftRooms, ...maintenance },
  researchWithMaintenanceBreach: {
    ...shiftRooms,
    ...maintenance,
    containmentAftermath: researchWithContainmentBreach.containmentAftermath,
  },
  researchWithIncident: {
    ...shiftRooms,
    ...maintenance,
    laboratoryAmenities: {
      ...maintenance.laboratoryAmenities,
      shift: incidentShift,
    },
  },
  researchWithIncidentBreach: {
    ...shiftRooms,
    ...maintenance,
    laboratoryAmenities: {
      ...maintenance.laboratoryAmenities,
      shift: incidentShift,
    },
    containmentAftermath: researchWithContainmentBreach.containmentAftermath,
  },
  researchWithSecurity: supervisedFacility,
  researchWithInterconnectedFloors: interconnectedFacility,
  researchWithInterconnectedBreach: {
    ...interconnectedFacility,
    containmentAftermath: researchWithContainmentBreach.containmentAftermath,
  },
  researchWithContainmentOrigin: {
    ...interconnectedFacility,
    laboratoryAmenities: {
      ...interconnectedFacility.laboratoryAmenities,
      shift: { ...interconnectedFacility.laboratoryAmenities.shift, outbreakOrigin: true },
    },
    containmentAftermath: researchWithContainmentBreach.containmentAftermath,
  },
  researchWithSecurityBreach: {
    ...supervisedFacility,
    containmentAftermath: researchWithContainmentBreach.containmentAftermath,
  },
  ship: {
    ...fixtures,
    keypad: "steel",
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
  lever: true,
  do: [{ type: "toggleDoor", tag: maintenanceTag }],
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
const facilityEntry = { x: 2 + rockBorder, y: 3 + rockBorder };
export const researchEntryFromDepot = { x: 9, y: 6 };
export const depotResearchStairs = { x: 5, y: 17 };
const shipEntry = { x: 2, y: 15 };
const sewerEntry = { x: 1, y: 1 };
const labSize = (depth: number) => [100, 115, 130, 150][depth - 1]!;
const labDown = (depth: number) => ({ x: facilityEntry.x, y: labSize(depth) - 4 - rockBorder });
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
    } else {
      exits.push({
        kind: "up",
        position: researchEntryFromDepot,
        destination: "location.depot",
        arrival: depotResearchStairs,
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
        theme:
          depth === 1
            ? "researchWithInterconnectedBreach"
            : depth === 3
              ? "researchWithContainmentOrigin"
              : "researchWithInterconnectedFloors",
        depth,
        width: labSize(depth),
        height: labSize(depth),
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
