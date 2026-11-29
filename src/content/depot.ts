import type { ContentRegistry } from "../sim/templates";
import type { LocationBlueprint } from "../sim/world/build-location";
import { brains, creatures, relations } from "./creatures";
import { items } from "./items";

const floor = 0;
const wall = 1;
const rubble = 2;
const doorway = 3;

export const depotContent = {
  tiles: [
    {
      id: "tile.floor",
      passable: true,
      transparent: true,
      nameKey: "tile.floor.name",
      glyph: { ch: ".", fg: "floor" },
    },
    {
      id: "tile.wall",
      passable: false,
      transparent: false,
      nameKey: "tile.wall.name",
      glyph: { ch: "#", fg: "wall" },
    },
    {
      id: "tile.rubble",
      passable: false,
      transparent: true,
      nameKey: "tile.rubble.name",
      glyph: { ch: "~", fg: "dim" },
    },
    {
      id: "tile.doorway",
      passable: true,
      transparent: true,
      nameKey: "tile.doorway.name",
      glyph: { ch: "+", fg: "door" },
    },
  ],
  creatures,
  brains,
  relations,
  items,
} as const satisfies ContentRegistry;

export const depot = {
  id: "location.depot",
  width: 132,
  height: 64,
  background: wall,
  player: { id: 1, templateId: "creature.courier", position: { x: 12, y: 10 } },
  actors: [
    { id: 2, templateId: "creature.rat", position: { x: 20, y: 10 } },
    { id: 3, templateId: "creature.cat", position: { x: 49, y: 10 } },
    { id: 4, templateId: "creature.bandit", position: { x: 81, y: 9 } },
    { id: 5, templateId: "creature.mutant", position: { x: 114, y: 12 } },
    { id: 6, templateId: "creature.settler", position: { x: 10, y: 16 } },
    { id: 7, templateId: "creature.banditShooter", position: { x: 88, y: 13 } },
    { id: 8, templateId: "creature.cyborg", position: { x: 115, y: 16 } },
  ],
  floorItems: [
    { templateId: "item.ammo", count: 8, position: { x: 12, y: 10 } },
    { templateId: "item.knife", count: 1, position: { x: 12, y: 10 } },
    { templateId: "item.jacket", count: 1, position: { x: 13, y: 9 } },
    { templateId: "item.cannedFood", count: 2, position: { x: 14, y: 9 } },
    { templateId: "item.pipe", count: 1, position: { x: 15, y: 10 } },
    { templateId: "item.pistol", count: 1, loaded: 6, position: { x: 12, y: 8 } },
    { templateId: "item.shell", count: 4, position: { x: 16, y: 10 } },
    { templateId: "item.sawnOff", count: 1, loaded: 2, position: { x: 17, y: 10 } },
  ],
  areas: [
    { x: 3, y: 3, width: 23, height: 16, tile: floor },
    { x: 37, y: 3, width: 25, height: 17, tile: floor },
    { x: 73, y: 5, width: 22, height: 14, tile: floor },
    { x: 106, y: 4, width: 23, height: 17, tile: floor },
    { x: 12, y: 31, width: 20, height: 18, tile: floor },
    { x: 55, y: 29, width: 31, height: 27, tile: floor },
    { x: 104, y: 35, width: 23, height: 26, tile: floor },
    { x: 26, y: 9, width: 11, height: 3, tile: floor },
    { x: 62, y: 9, width: 11, height: 3, tile: floor },
    { x: 95, y: 9, width: 11, height: 3, tile: floor },
    { x: 17, y: 19, width: 3, height: 12, tile: floor },
    { x: 32, y: 39, width: 23, height: 3, tile: floor },
    { x: 81, y: 19, width: 3, height: 10, tile: floor },
    { x: 86, y: 43, width: 18, height: 3, tile: floor },
    { x: 114, y: 21, width: 3, height: 14, tile: floor },
  ],
  features: [
    { x: 26, y: 9, tile: wall },
    { x: 26, y: 10, tile: doorway },
    { x: 26, y: 11, tile: wall },
    { x: 62, y: 9, tile: wall },
    { x: 62, y: 10, tile: doorway },
    { x: 62, y: 11, tile: wall },
    { x: 95, y: 9, tile: wall },
    { x: 95, y: 10, tile: doorway },
    { x: 95, y: 11, tile: wall },
    { x: 17, y: 19, tile: wall },
    { x: 18, y: 19, tile: doorway },
    { x: 19, y: 19, tile: wall },
    { x: 11, y: 7, tile: wall },
    { x: 16, y: 7, tile: wall },
    { x: 11, y: 14, tile: wall },
    { x: 16, y: 14, tile: wall },
    { x: 43, y: 8, tile: wall },
    { x: 43, y: 12, tile: wall },
    { x: 50, y: 8, tile: wall },
    { x: 50, y: 12, tile: wall },
    { x: 9, y: 11, tile: rubble },
    { x: 9, y: 12, tile: rubble },
    { x: 10, y: 12, tile: rubble },
    { x: 57, y: 14, tile: rubble },
    { x: 58, y: 14, tile: rubble },
    { x: 58, y: 15, tile: rubble },
    { x: 71, y: 37, tile: wall },
    { x: 75, y: 37, tile: wall },
    { x: 71, y: 49, tile: wall },
    { x: 75, y: 49, tile: wall },
    { x: 122, y: 44, tile: rubble },
    { x: 123, y: 44, tile: rubble },
  ],
} as const satisfies LocationBlueprint;
