import { chatTags } from "./chatter";
import type { Point } from "../sim/core/geometry";
import type { LocationMap } from "../sim/world/build-location";
import type { GeneratorParams, LocationDefinition, LocationExit } from "../sim/world/world";
import { depot, doorTiles } from "./depot";
import { depotResearchStairs, generatedDungeons, researchEntryFromDepot } from "./dungeons";
import { questTags } from "./quests";
import { basementTags } from "./objects";
import { terminalFlags } from "./terminals";
import { labCodeKey, warehouseGateTag } from "./security";
import { shopHours, travelers, witnessAppointment } from "./calendar";
import { fixtures, lightTiles } from "./lighting";
import { guideHome, guideTags, guideTriggers, guideCodeKey } from "./guide";

const floor = 0;
const weakWall = 4;
const wall = 1;
const rock = 6;
const depotExit = { x: 3, y: 10 };
const settlementDepot = { x: 5, y: 10 };
const settlementWastes = { x: 28, y: 10 };
const wastesSettlement = { x: 4, y: 12 };
const wastesCave = { x: 42, y: 7 };
const wastesLab = { x: 42, y: 18 };
const wastesBasement = { x: 43, y: 20 };
const basementUp = { x: 2, y: 5 };
const caveUp = { x: 4, y: 5 };
const caveDown = { x: 46, y: 28 };
const labUp = { x: 5, y: 5 };
const labDown = { x: 49, y: 27 };

export const settlementFireRoom = {
  features: [
    ...[10, 11, 12, 13, 14, 15, 16].flatMap((x) => [12, 16].map((y) => ({ x, y, tile: wall }))),
    ...[13, 15].flatMap((y) => [10, 16].map((x) => ({ x, y, tile: wall }))),
    { x: 16, y: 14, tile: wall },
    { x: 11, y: 13, tile: lightTiles.fire },
    { x: 15, y: 15, tile: lightTiles.fire },
  ],
  door: { position: { x: 10, y: 14 }, ...doorTiles, open: false, tag: "settlement.fireRoom" },
};

const settlement: LocationMap = {
  id: "location.settlement",
  lighting: "outdoor",
  width: 34,
  height: 22,
  background: rock,
  outline: { tile: wall, around: [floor] },
  areas: [
    { x: 2, y: 2, width: 30, height: 18, tile: floor },
    { x: 17, y: 2, width: 1, height: 18, tile: wall },
  ],
  features: [
    { x: 7, y: 11, tile: lightTiles.fire },
    ...settlementFireRoom.features,
    { x: 21, y: 10, tile: lightTiles.lamp },
    { x: 25, y: 17, tile: lightTiles.lamp },
    { x: 11, y: 5, tile: wall },
    { x: 11, y: 6, tile: wall },
    { x: 11, y: 7, tile: wall },
    { x: 24, y: 14, tile: wall },
    { x: 25, y: 14, tile: wall },
    { x: 26, y: 14, tile: wall },
    ...[2, 3, 4, 5, 6].map((y) => ({ x: 27, y, tile: wall })),
    ...[28, 30, 31].map((x) => ({ x, y: 6, tile: wall })),
    ...[8, 9, 10, 11, 12, 13].flatMap((y) => [19, 24].map((x) => ({ x, y, tile: wall }))),
    ...[20, 21, 22, 23].map((x) => ({ x, y: 8, tile: wall })),
    ...[20, 21, 23].map((x) => ({ x, y: 13, tile: wall })),
  ],
  doors: [
    settlementFireRoom.door,
    { position: { x: 17, y: 10 }, ...doorTiles, open: false },
    { position: { x: 11, y: 6 }, ...doorTiles, open: false, locked: true },
    { position: { x: 29, y: 6 }, ...doorTiles, open: false, locked: true, tag: warehouseGateTag },
    {
      position: { x: 22, y: 13 },
      ...doorTiles,
      open: false,
      locked: true,
      tag: "settlement.shop",
      hours: shopHours,
    },
  ],
  actors: [
    {
      id: 1,
      position: { x: 8, y: 5 },
      templateId: "creature.settler",
      schedule: "schedule.settler",
      lightSource: fixtures.carried,
    },
    {
      id: 2,
      position: { x: 26, y: 16 },
      templateId: "creature.merchant",
      schedule: "schedule.merchant",
    },
    { id: 3, position: { x: 12, y: 15 }, templateId: "creature.medic" },
    {
      id: 4,
      position: { x: 26, y: 15 },
      templateId: "creature.settlementGuard",
      schedule: "schedule.guard",
    },
    { id: 5, position: { x: 27, y: 17 }, templateId: "creature.settlementGuard" },
    { id: 6, position: { x: 27, y: 12 }, templateId: "creature.witness", tag: travelers.witness },
    {
      id: 7,
      position: { x: 29, y: 13 },
      templateId: "creature.lodger",
      tag: travelers.lodger,
      schedule: "schedule.lodger",
    },
    {
      id: 8,
      position: { x: 6, y: 10 },
      templateId: "creature.companionFighter",
      tag: "settlement.vera",
    },
    {
      id: 9,
      position: { x: 8, y: 10 },
      templateId: "creature.companionTechnician",
      tag: "settlement.ilya",
    },
    {
      id: 10,
      position: { x: 6, y: 12 },
      templateId: "creature.villagerOld",
      tag: chatTags.oldMan,
      activity: "sit",
    },
    {
      id: 11,
      position: { x: 8, y: 12 },
      templateId: "creature.villagerStoveKeeper",
      tag: chatTags.stoveKeeper,
      activity: "sit",
    },
    {
      id: 12,
      position: { x: 20, y: 16 },
      templateId: "creature.villagerLamplighter",
      tag: chatTags.lamplighter,
      activity: "guard",
    },
    {
      id: 13,
      position: { x: 21, y: 17 },
      templateId: "creature.villagerLaundress",
      tag: chatTags.laundress,
      activity: "guard",
    },
  ],
  floorItems: [
    { position: { x: 8, y: 8 }, templateId: "item.cannedFood", count: 2 },
    { position: { x: 6, y: 3 }, templateId: "item.noisemaker", count: 2 },
    { position: { x: 22, y: 15 }, templateId: "item.token", count: 50 },
    { position: { x: 30, y: 3 }, templateId: "item.medkit", count: 1 },
  ],
  terminals: [
    { position: { x: 13, y: 17 }, templateId: "terminal.settlement" },
    { position: { x: 29, y: 8 }, templateId: "terminal.warehouse" },
  ],
  objects: [{ position: { x: 7, y: 14 }, templateId: "object.bed" }],
  zones: {
    shopCounter: { x: 22, y: 10, width: 1, height: 1 },
    merchantHome: { x: 26, y: 16, width: 1, height: 1 },
    shopWatch: { x: 23, y: 14, width: 1, height: 1 },
    nightWatch: { x: 26, y: 15, width: 1, height: 1 },
    settlerSquare: { x: 7, y: 7, width: 3, height: 2 },
    settlerHome: { x: 8, y: 5, width: 1, height: 1 },
    lodgerWork: { x: 29, y: 13, width: 1, height: 1 },
    // Round the fire: Gleb picks a free seat there.
    glebSeat: { x: 5, y: 9, width: 5, height: 5 },
  },
  triggers: [
    {
      id: "settlement.scheduleWitness",
      on: { type: "locationEntered", location: "location.settlement" },
      once: true,
      do: [witnessAppointment],
    },
    guideHome,
  ],
};

const wastes: LocationMap = {
  id: "location.wastes",
  lighting: "outdoor",
  width: 49,
  height: 25,
  background: rock,
  areas: [
    { x: 2, y: 2, width: 45, height: 21, tile: floor },
    { x: 19, y: 2, width: 4, height: 8, tile: rock },
    { x: 27, y: 16, width: 7, height: 7, tile: rock },
    { x: 36, y: 8, width: 4, height: 6, tile: rock },
  ],
  features: [
    { x: 8, y: 16, tile: lightTiles.fire },
    { x: 9, y: 8, tile: 2 },
    { x: 10, y: 9, tile: 2 },
    { x: 15, y: 17, tile: 2 },
    { x: 32, y: 7, tile: rock },
  ],
  actors: [
    { id: 1, position: { x: 25, y: 13 }, templateId: "creature.cat" },
    { id: 2, position: { x: 8, y: 18 }, templateId: "creature.scrapBuyer" },
    { id: 3, position: { x: 7, y: 14 }, templateId: "creature.contact", tag: questTags.contact },
    { id: 4, position: { x: 9, y: 17 }, templateId: "creature.scrapGuard" },
    { id: 5, position: { x: 7, y: 19 }, templateId: "creature.scrapGuard" },
  ],
  floorItems: [{ position: { x: 16, y: 10 }, templateId: "item.medkit", count: 1 }],
  zones: {
    witnessCache: { x: 12, y: 13, width: 1, height: 1 },
    lodgerShelter: { x: 4, y: 16, width: 1, height: 1 },
  },
  triggers: [
    {
      id: "wastes.contactLost",
      on: { type: "actorDied", tag: questTags.contact },
      once: true,
      do: [{ type: "setFlag", key: "wastes.contactLost", value: true }],
    },
  ],
};

const basement: LocationMap = {
  id: "location.lab.basement",
  width: 25,
  height: 11,
  background: rock,
  outline: { tile: wall, around: [floor] },
  areas: [
    { x: 1, y: 2, width: 23, height: 7, tile: floor },
    { x: 7, y: 2, width: 1, height: 7, tile: wall },
    { x: 14, y: 2, width: 1, height: 7, tile: wall },
    { x: 18, y: 2, width: 1, height: 3, tile: wall },
    { x: 21, y: 2, width: 1, height: 3, tile: wall },
    { x: 18, y: 4, width: 4, height: 1, tile: wall },
  ],
  features: [{ x: 20, y: 4, tile: weakWall }],
  doors: [
    {
      position: { x: 7, y: 5 },
      ...doorTiles,
      open: false,
      locked: true,
      tag: basementTags.entrance,
      interaction: "object.labKeyDoor",
    },
    { position: { x: 14, y: 5 }, ...doorTiles, open: false, locked: true, tag: basementTags.gates },
    {
      position: { x: 7, y: 3 },
      ...doorTiles,
      open: false,
      locked: true,
      tag: "lab.serviceDoor",
      codeLock: {
        codeKey: labCodeKey,
        length: 4,
        look: "patched",
        titleKey: "door.labService.name",
        onError: [{ type: "message", textKey: "terminal.lab.keypad.error" }],
      },
    },
  ],
  actors: [
    {
      id: 1,
      position: { x: 5, y: 5 },
      templateId: "creature.labGuard",
      tag: basementTags.guard,
      activity: "guard",
      faction: "faction.labSecurity",
    },
    {
      id: 2,
      position: { x: 11, y: 7 },
      templateId: "creature.technician",
      tag: questTags.technician,
    },
  ],
  objects: [
    { position: { x: 10, y: 4 }, templateId: "object.labLever" },
    { position: { x: 22, y: 4 }, templateId: "object.labChest" },
    { position: { x: 11, y: 3 }, templateId: "object.explosiveBarrel" },
    { position: { x: 12, y: 3 }, templateId: "object.explosiveBarrel" },
    { position: { x: 13, y: 3 }, templateId: "object.explosiveBarrel" },
  ],
  floorItems: [
    { position: { x: 5, y: 6 }, templateId: "item.fragGrenade", count: 2 },
    { position: { x: 19, y: 2 }, templateId: "item.token", count: 85 },
    { position: { x: 20, y: 2 }, templateId: "item.medkit", count: 2 },
  ],
  terminals: [{ position: { x: 4, y: 7 }, templateId: "terminal.lab" }],
  zones: {
    ambush: { x: 17, y: 2, width: 1, height: 7 },
    reinforcements: { x: 21, y: 6, width: 3, height: 3 },
  },
  triggers: [
    {
      id: "basement.technicianLost",
      on: { type: "actorDied", tag: questTags.technician },
      once: true,
      do: [{ type: "setFlag", key: "basement.technicianLost", value: true }],
    },
    {
      id: "basement.guard",
      on: { type: "actorDied", tag: basementTags.guard },
      once: true,
      do: [{ type: "message", textKey: "script.basement.guardFell" }],
    },
    {
      id: "basement.ambush",
      on: { type: "enterZone", zone: "ambush", playerOnly: true },
      if: { type: "not", of: { type: "flag", key: terminalFlags.securityOffline, equals: true } },
      once: true,
      do: [
        { type: "message", textKey: "script.basement.ambush", important: true },
        { type: "spawn", creature: "creature.rat", at: "reinforcements" },
        { type: "spawn", creature: "creature.rat", at: "reinforcements" },
      ],
    },
  ],
};

const wingDepot = { x: 127, y: 5 };
const wingUp = { x: 2, y: 10 };

/** The security wing under the old warehouse, dark until the breaker is pulled. */
const securityWing: LocationMap = {
  id: "location.securityWing",
  lighting: "dark",
  width: 46,
  height: 20,
  background: rock,
  outline: { tile: wall, around: [floor] },
  areas: [
    { x: 1, y: 7, width: 9, height: 7, tile: floor },
    { x: 10, y: 9, width: 35, height: 3, tile: floor },
    { x: 11, y: 2, width: 7, height: 6, tile: floor },
    { x: 22, y: 13, width: 8, height: 6, tile: floor },
    { x: 39, y: 13, width: 6, height: 4, tile: floor },
    { x: 36, y: 2, width: 9, height: 6, tile: floor },
    { x: 20, y: 9, width: 1, height: 3, tile: wall },
    { x: 32, y: 9, width: 1, height: 3, tile: wall },
  ],
  features: [
    { x: 14, y: 8, tile: wall },
    { x: 25, y: 12, tile: wall },
    { x: 41, y: 12, tile: wall },
    { x: 40, y: 8, tile: wall },
  ],
  doors: [
    { position: { x: 14, y: 8 }, ...doorTiles, open: false },
    {
      position: { x: 20, y: 10 },
      ...doorTiles,
      open: false,
      locked: true,
      codeLock: {
        codeKey: guideCodeKey,
        length: 4,
        look: "steel",
        titleKey: "door.securityWing.name",
      },
    },
    { position: { x: 25, y: 12 }, ...doorTiles, open: false },
    {
      position: { x: 32, y: 10 },
      ...doorTiles,
      open: false,
      locked: true,
      tag: guideTags.passDoor,
      interaction: "object.wingPassDoor",
    },
    { position: { x: 41, y: 12 }, ...doorTiles, open: true },
    { position: { x: 40, y: 8 }, ...doorTiles, open: false, locked: true, tag: guideTags.security },
  ],
  actors: [
    {
      id: 1,
      position: { x: 40, y: 4 },
      templateId: "creature.guardGleb",
      tag: guideTags.gleb,
      faction: "faction.settlers",
    },
  ],
  floorItems: [
    { position: { x: 4, y: 10 }, templateId: "item.walkie", count: 1 },
    { position: { x: 26, y: 16 }, templateId: "item.securityPass", count: 1 },
  ],
  objects: [
    { position: { x: 12, y: 1 }, templateId: "object.wingBreaker" },
    { position: { x: 27, y: 16 }, templateId: "object.corpse" },
    { position: { x: 24, y: 8 }, templateId: "object.surveillanceCamera" },
    { position: { x: 35, y: 8 }, templateId: "object.surveillanceCamera" },
    { position: { x: 38, y: 8 }, templateId: "object.wingLever" },
  ],
  zones: {
    breakerRoom: { x: 11, y: 2, width: 7, height: 6 },
    codeDoor: { x: 17, y: 9, width: 3, height: 3 },
    pastCode: { x: 21, y: 9, width: 3, height: 3 },
    archive: { x: 22, y: 13, width: 8, height: 6 },
    cameraCorridor: { x: 33, y: 9, width: 3, height: 3 },
    securityDoor: { x: 37, y: 9, width: 6, height: 3 },
    // The doorway of the guard room and just inside: Gleb is in sight.
    glebSight: { x: 39, y: 7, width: 3, height: 2 },
    storeroom: { x: 39, y: 13, width: 6, height: 4 },
  },
  triggers: guideTriggers,
};

function exit(
  kind: LocationExit["kind"],
  position: Point,
  destination: string,
  arrival: Point,
): LocationExit {
  return { kind, position, destination, arrival };
}

function authored(
  map: LocationMap,
  kind: LocationDefinition["kind"],
  entry: Point,
  exits: readonly LocationExit[],
): LocationDefinition {
  return {
    id: map.id,
    nameKey: `${map.id}.name`,
    kind,
    ...(map.lighting ? { lighting: map.lighting } : {}),
    entry,
    source: { kind: "map", map },
    exits,
  };
}

function dungeon(
  id: string,
  entry: Point,
  source: GeneratorParams,
  exits: readonly LocationExit[],
): LocationDefinition {
  return {
    id,
    nameKey: `${id}.name`,
    kind: "dungeon",
    lighting: source.kind === "caves" ? "dark" : "lit",
    entry,
    source,
    exits,
  };
}

export const basementExit = exit("down", wastesBasement, basement.id, basementUp);
export const basementLocation = authored(basement, "dungeon", basementUp, [
  exit("up", basementUp, wastes.id, wastesBasement),
]);

const caves = { kind: "caves", width: 52, height: 34, floor, wall: rock } as const;
const lab = {
  kind: "rooms",
  width: 55,
  height: 33,
  floor,
  wall,
  bedrock: rock,
  door: doorTiles,
} as const;

export const depotWorld = [
  authored(depot, "settlement", depot.player.position, [
    exit("exit", depotExit, settlement.id, settlementDepot),
    exit("down", depotResearchStairs, "location.research.1", researchEntryFromDepot),
    exit("down", wingDepot, securityWing.id, wingUp),
  ]),
  authored(securityWing, "dungeon", wingUp, [exit("up", wingUp, "location.depot", wingDepot)]),
  authored(settlement, "settlement", settlementDepot, [
    exit("exit", settlementDepot, depot.id, depotExit),
    exit("exit", settlementWastes, wastes.id, wastesSettlement),
  ]),
  authored(wastes, "outdoor", wastesSettlement, [
    exit("exit", wastesSettlement, settlement.id, settlementWastes),
    exit("down", wastesCave, "location.cave.1", caveUp),
    exit("down", wastesLab, "location.lab.1", labUp),
    basementExit,
  ]),
  basementLocation,
  dungeon(
    "location.cave.1",
    caveUp,
    {
      ...caves,
      population: [{ templateId: "creature.rat", count: 3, activity: "wander", cluster: true }],
    },
    [exit("up", caveUp, wastes.id, wastesCave), exit("down", caveDown, "location.cave.2", caveUp)],
  ),
  dungeon(
    "location.cave.2",
    caveUp,
    {
      ...caves,
      population: [
        { templateId: "creature.rat", count: 3, activity: "wander", cluster: true },
        { templateId: "creature.cat", count: 1 },
      ],
    },
    [
      exit("up", caveUp, "location.cave.1", caveDown),
      exit("down", caveDown, "location.cave.3", caveUp),
    ],
  ),
  dungeon(
    "location.cave.3",
    caveUp,
    {
      ...caves,
      population: [
        { templateId: "creature.mutant", count: 1, activity: "sleep" },
        { templateId: "creature.mutant", count: 1, activity: "eat" },
      ],
    },
    [exit("up", caveUp, "location.cave.2", caveDown)],
  ),
  dungeon(
    "location.lab.1",
    labUp,
    {
      ...lab,
      population: [
        { templateId: "creature.bandit", count: 1, activity: "guard" },
        { templateId: "creature.banditShooter", count: 1, activity: "guard" },
        { templateId: "creature.grenadier", count: 1 },
      ],
    },
    [exit("up", labUp, wastes.id, wastesLab), exit("down", labDown, "location.lab.2", labUp)],
  ),
  dungeon(
    "location.lab.2",
    labUp,
    {
      ...lab,
      population: [{ templateId: "creature.cyborg", count: 2 }],
    },
    [exit("up", labUp, "location.lab.1", labDown)],
  ),
  ...generatedDungeons,
] as const satisfies readonly LocationDefinition[];
