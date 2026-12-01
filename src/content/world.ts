import type { Point } from "../sim/core/geometry";
import type { LocationMap } from "../sim/world/build-location";
import type { GeneratorParams, LocationDefinition, LocationExit } from "../sim/world/world";
import { depot, doorTiles } from "./depot";
import { questTags } from "./quests";
import { basementTags } from "./objects";

const floor = 0;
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

const settlement: LocationMap = {
  id: "location.settlement",
  width: 34,
  height: 22,
  background: rock,
  outline: { tile: wall, around: [floor] },
  areas: [
    { x: 2, y: 2, width: 30, height: 18, tile: floor },
    { x: 17, y: 2, width: 1, height: 18, tile: wall },
  ],
  features: [
    { x: 11, y: 5, tile: wall },
    { x: 11, y: 6, tile: wall },
    { x: 11, y: 7, tile: wall },
    { x: 24, y: 14, tile: wall },
    { x: 25, y: 14, tile: wall },
    { x: 26, y: 14, tile: wall },
  ],
  doors: [
    { position: { x: 17, y: 10 }, ...doorTiles, open: false },
    { position: { x: 11, y: 6 }, ...doorTiles, open: false, locked: true },
  ],
  actors: [
    { id: 1, position: { x: 8, y: 5 }, templateId: "creature.settler" },
    { id: 2, position: { x: 26, y: 16 }, templateId: "creature.merchant" },
    { id: 3, position: { x: 12, y: 15 }, templateId: "creature.medic" },
  ],
  floorItems: [
    { position: { x: 8, y: 8 }, templateId: "item.cannedFood", count: 2 },
    { position: { x: 22, y: 15 }, templateId: "item.token", count: 50 },
  ],
};

const wastes: LocationMap = {
  id: "location.wastes",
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
    { x: 9, y: 8, tile: 2 },
    { x: 10, y: 9, tile: 2 },
    { x: 15, y: 17, tile: 2 },
    { x: 32, y: 7, tile: rock },
  ],
  actors: [
    { id: 1, position: { x: 25, y: 13 }, templateId: "creature.cat" },
    { id: 2, position: { x: 8, y: 18 }, templateId: "creature.scrapBuyer" },
    { id: 3, position: { x: 7, y: 14 }, templateId: "creature.contact", tag: questTags.contact },
  ],
  floorItems: [{ position: { x: 16, y: 10 }, templateId: "item.medkit", count: 1 }],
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
  ],
  features: [],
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
  ],
  actors: [
    { id: 1, position: { x: 5, y: 5 }, templateId: "creature.labGuard", tag: basementTags.guard },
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
  ],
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
      once: true,
      do: [
        { type: "message", textKey: "script.basement.ambush", important: true },
        { type: "spawn", creature: "creature.rat", at: "reinforcements" },
        { type: "spawn", creature: "creature.rat", at: "reinforcements" },
      ],
    },
  ],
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
  return { id, nameKey: `${id}.name`, kind: "dungeon", entry, source, exits };
}

export const basementExit = exit("down", wastesBasement, basement.id, basementUp);
export const basementLocation = authored(basement, "dungeon", basementUp, [
  exit("up", basementUp, wastes.id, wastesBasement),
]);

const caves = { kind: "caves", width: 52, height: 34, floor, wall: rock } as const;
const lab = { kind: "rooms", width: 55, height: 33, floor, wall, door: doorTiles } as const;

export const depotWorld = [
  authored(depot, "settlement", depot.player.position, [
    exit("exit", depotExit, settlement.id, settlementDepot),
  ]),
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
      population: [{ templateId: "creature.rat", count: 2 }],
    },
    [exit("up", caveUp, wastes.id, wastesCave), exit("down", caveDown, "location.cave.2", caveUp)],
  ),
  dungeon(
    "location.cave.2",
    caveUp,
    {
      ...caves,
      population: [
        { templateId: "creature.rat", count: 3 },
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
      population: [{ templateId: "creature.mutant", count: 2 }],
    },
    [exit("up", caveUp, "location.cave.2", caveDown)],
  ),
  dungeon(
    "location.lab.1",
    labUp,
    {
      ...lab,
      population: [{ templateId: "creature.bandit", count: 2 }],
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
] as const satisfies readonly LocationDefinition[];
