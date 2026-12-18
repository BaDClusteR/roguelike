import type { OverworldRules } from "../sim/world/overworld";
import type { TileTemplate } from "../sim/templates";
import { dungeonSites } from "./dungeons";
import { lightTiles } from "./lighting";

const landscape = {
  plain: 14,
  forest: 15,
  hill: 16,
  water: 17,
  ruins: 18,
  road: 19,
  mountain: 20,
} as const;

export const overworldTiles = (
  [
    {
      id: "tile.region.plain",
      passable: true,
      transparent: true,
      travelMinutes: 25,
      glyph: { ch: "·", fg: "regionPlain" },
    },
    {
      id: "tile.region.forest",
      passable: true,
      transparent: true,
      travelMinutes: 40,
      glyph: { ch: "♣", fg: "regionForest" },
    },
    {
      id: "tile.region.hill",
      passable: true,
      transparent: true,
      travelMinutes: 45,
      glyph: { ch: "^", fg: "regionHill" },
    },
    {
      id: "tile.region.water",
      passable: false,
      transparent: true,
      glyph: { ch: "~", fg: "regionWater" },
    },
    {
      id: "tile.region.ruins",
      passable: true,
      transparent: true,
      travelMinutes: 35,
      glyph: { ch: "%", fg: "regionRuin" },
    },
    {
      id: "tile.region.road",
      passable: true,
      transparent: true,
      travelMinutes: 15,
      glyph: { ch: "∙", fg: "regionRoad" },
    },
    {
      id: "tile.region.mountain",
      passable: false,
      transparent: false,
      glyph: { ch: "▲", fg: "regionHill" },
    },
  ] as const
).map((tile) => ({ ...tile, nameKey: `${tile.id}.name` })) satisfies readonly TileTemplate[];

const roadsideRooms = {
  kind: "rooms",
  width: 32,
  height: 25,
  floor: 0,
  wall: 1,
  bedrock: 6,
  population: [{ templateId: "creature.rat", count: 2, activity: "wander" }],
} as const;

export const overworld = {
  id: "location.overworld",
  nameKey: "location.overworld.name",
  width: 42,
  height: 24,
  landscape,
  sites: [
    {
      id: "site.depot",
      kind: "ruins",
      location: "location.depot",
      population: 1,
      near: { x: 10, y: 12 },
      exit: { x: 3, y: 16 },
      land: "ruins",
    },
    {
      id: "site.settlement",
      kind: "settlement",
      location: "location.settlement",
      faction: "faction.settlers",
      population: 22,
      near: { x: 16, y: 11 },
      exit: { x: 2, y: 8 },
      land: "plain",
      shore: true,
    },
    {
      id: "site.wastes",
      kind: "wastes",
      location: "location.wastes",
      faction: "faction.scrappers",
      population: 4,
      near: { x: 23, y: 12 },
      exit: { x: 3, y: 19 },
      land: "plain",
    },
    {
      id: "site.cave",
      kind: "cave",
      location: "location.cave.1",
      population: 0,
      near: { x: 27, y: 8 },
      exit: { x: 5, y: 5 },
      land: "hill",
    },
    {
      id: "site.laboratory",
      kind: "laboratory",
      location: "location.lab.1",
      population: 3,
      near: { x: 31, y: 14 },
      exit: { x: 6, y: 5 },
      land: "hill",
    },
    {
      id: "site.ruins",
      kind: "ruins",
      location: "location.roadsideRuins",
      population: 0,
      near: { x: 21, y: 18 },
      exit: { x: 3, y: 3 },
      land: "ruins",
      local: { nameKey: "location.roadsideRuins.name", entry: { x: 3, y: 3 } },
    },
  ],
  additionalSites: dungeonSites,
  generators: {
    ruins: {
      default: roadsideRooms,
      nearby: {
        forest: { ...roadsideRooms, width: 36, height: 27 },
        hill: { ...roadsideRooms, width: 30, height: 27 },
      },
    },
  },
  encounters: {
    plain: {
      chance: 5,
      creature: "creature.rat",
      floor: 0,
      obstacle: 6,
      camp: { percent: 40, creature: "creature.traveler", fire: lightTiles.fire },
    },
    forest: {
      chance: 9,
      creature: "creature.cat",
      floor: 0,
      obstacle: 6,
      camp: { percent: 30, creature: "creature.traveler", fire: lightTiles.fire },
    },
    hill: { chance: 7, creature: "creature.rat", floor: 0, obstacle: 6 },
    ruins: {
      chance: 8,
      creature: "creature.bandit",
      floor: 0,
      obstacle: 1,
      camp: { percent: 40, creature: "creature.bandit", fire: lightTiles.fire },
    },
    road: {
      chance: 2,
      creature: "creature.bandit",
      floor: 0,
      obstacle: 1,
      camp: { percent: 50, creature: "creature.traveler", fire: lightTiles.fire },
    },
  },
} as const satisfies OverworldRules;
