import { researchTraces, shipTraces } from "./traces";
import type { FacilityTemplate, FacilityZone } from "../sim/world/facility";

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
    nameKey: "facility.research.name",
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
    nameKey: "location.ship.name",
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

export const laboratoryTerrain = { caveIn: 26, boundary: 27 } as const;
