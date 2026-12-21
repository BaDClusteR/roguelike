import { hackWords } from "./hack-words";
import { walkie, walkieDialogs } from "./walkie";
import { chats, chatterDialogs } from "./chatter";
import { traceContent, traceItems, traceObjects, staffTerminals } from "./traces";
import { facilities } from "./facilities";
import { roomRoles } from "./rooms";
import { fittingLetters, fittingTiles } from "./rooms/fittings";
import { facilityObjects, furnitureTiles } from "./rooms/furniture";
import type { ContentRegistry, TileTemplate } from "../sim/templates";
import type { LocationBlueprint } from "../sim/world/build-location";
import { brains, creatures, relations } from "./creatures";
import { items } from "./items";
import { looks } from "./looks";
import { memoRules } from "./memo";
import { pictures } from "./looks/pictures";
import { effects, psiAbilities } from "./effects";
import { needEffects, needs } from "./needs";
import { fixtures, lighting, lightTiles } from "./lighting";
import { roofs, weather } from "./weather";
import { noise } from "./noise";
import { progression } from "./progression";
import { duels, perks } from "./combat-depth";
import { bodies, recovery, woundEffects } from "./wounds";

import { dayCycle, storyStart } from "./calendar";
import { acquaintances, dialogs, schedules } from "./characters";
import { guideItems, guideObjects } from "./guide";
import { quests } from "./quests";
import { radio } from "./radio";
import { trade } from "./trade";
import { objects } from "./objects";
import { facilityCodes, facilityLever, facilityTerminals, generationThemes } from "./dungeons";
import { terminals } from "./terminals";
import { depotClosetCodeKey, doorCodes, hackLevels, hackPrograms, keypadLockout } from "./security";
import { TICKS_PER_SECOND } from "../sim/core/time";

import { overworld, overworldTiles } from "./overworld";

const floor = 0;
const wall = 1;
const rubble = 2;
const doorway = 3;
const weakWall = 4;
const floorTile = {
  id: "tile.floor",
  passable: true,
  transparent: true,
  nameKey: "tile.floor.name",
  glyph: { ch: ".", fg: "floor" },
  stainSurface: "floor",
  bare: true,
} as const satisfies TileTemplate;
const solid = 6;
export const doorTiles = { closedTile: 7, openTile: 8 } as const;
export const depotTools = [
  { templateId: "item.smokeGrenade", count: 2, position: { x: 12, y: 11 } },
  { templateId: "item.flare", count: 2, position: { x: 12, y: 12 } },
  { templateId: "item.flashlight", count: 1, position: { x: 11, y: 9 } },
  { templateId: "item.radio", count: 1, position: { x: 13, y: 8 } },
  { templateId: "item.walkie", count: 1, position: { x: 16, y: 8 } },
] as const;

export const depotWeapons = [
  { templateId: "item.machinePistol", count: 1, loaded: 8, position: { x: 38, y: 14 } },
  { templateId: "item.revolver", count: 1, loaded: 2, position: { x: 39, y: 14 } },
  { templateId: "item.shotgun", count: 1, loaded: 2, position: { x: 40, y: 14 } },
] as const;

/** Every gun with and without parts, and the parts alone, to try fitting them. */
export const depotFittings = [
  { templateId: "item.silencer", count: 2, position: { x: 38, y: 18 } },
  { templateId: "item.pistolMagazine", count: 1, position: { x: 39, y: 18 } },
  { templateId: "item.machinePistolMagazine", count: 1, position: { x: 40, y: 18 } },
  {
    templateId: "item.pistol",
    count: 1,
    loaded: 12,
    fittings: ["item.silencer", "item.pistolMagazine"],
    position: { x: 42, y: 18 },
  },
  {
    templateId: "item.machinePistol",
    count: 1,
    loaded: 24,
    fittings: ["item.machinePistolMagazine"],
    position: { x: 43, y: 18 },
  },
  { templateId: "item.pistol", count: 1, loaded: 6, position: { x: 44, y: 18 } },
] as const;

/** A bench of charges from new to dead, to try the belt, both throws and the rust on them. */
export const depotCharges = [
  { templateId: "item.fragGrenade", count: 3, position: { x: 42, y: 14 } },
  { templateId: "item.fragGrenade", count: 1, age: 60, position: { x: 43, y: 14 } },
  { templateId: "item.fragGrenade", count: 1, age: 84, position: { x: 44, y: 14 } },
  { templateId: "item.fragGrenade", count: 1, age: 95, position: { x: 45, y: 14 } },
  { templateId: "item.mine", count: 3, position: { x: 42, y: 16 } },
  { templateId: "item.mine", count: 1, age: 60, position: { x: 43, y: 16 } },
] as const;

export const depotContent = {
  overworld,
  generationThemes,
  facilities,
  traces: traceContent,
  radio,
  roomRoles,
  party: {
    limit: 2,
    distance: 2,
    friendlyHits: 3,
    cooldown: 12 * TICKS_PER_SECOND,
    dialog: "dialog.companion",
  },
  habits: {
    "creature.rat": { pack: "habit.rat.pack" },
    "creature.cat": { fearLight: "habit.cat.fearLight", hitAndRun: "habit.cat.hitAndRun" },
    "creature.banditShooter": {
      holdPosition: "habit.bandit.holdPosition",
      takeCover: "habit.bandit.takeCover",
    },
    "creature.labGuard": { guardTerritory: "habit.guard.territory" },
    "creature.cyborg": { investigateNoise: "habit.cyborg.noise" },
  },
  liquids: { "blood.red": { blastRetention: { drops: 50, pool: 100 } } },
  duels,
  perks,
  bodies,
  recovery,
  tiles: [
    floorTile,
    {
      id: "tile.wall",
      passable: false,
      transparent: false,
      nameKey: "tile.wall.name",
      glyph: { ch: "#", fg: "wall" },
      wallStyle: "double",
      stainSurface: "wall",
      destructible: { hp: 14, becomes: "tile.debris" },
    },
    {
      id: "tile.rubble",
      passable: false,
      transparent: true,
      cover: true,
      nameKey: "tile.rubble.name",
      glyph: { ch: "~", fg: "dim" },
    },
    {
      id: "tile.doorway",
      passable: true,
      transparent: true,
      nameKey: "tile.doorway.name",
      glyph: { ch: "+", fg: "door" },
      destructible: { hp: 9, becomes: "tile.debris" },
    },
    {
      id: "tile.weakWall",
      passable: false,
      transparent: false,
      nameKey: "tile.weakWall.name",
      glyph: { ch: "#", fg: "metal" },
      wallStyle: "double",
      stainSurface: "wall",
      destructible: { hp: 12, becomes: "tile.debris", partition: true },
    },
    {
      id: "tile.debris",
      passable: true,
      transparent: true,
      nameKey: "tile.debris.name",
      drag: 4,
      glyph: { ch: ":", fg: "dim" },
      stainSurface: "floor",
    },
    {
      id: "tile.solid",
      passable: false,
      transparent: false,
      nameKey: "tile.solid.name",
      glyph: { ch: "#", fg: "wall" },
      stainSurface: "wall",
      destructible: { hp: 18, becomes: "tile.debris" },
    },
    {
      id: "tile.closedDoor",
      passable: false,
      transparent: false,
      nameKey: "tile.closedDoor.name",
      glyph: { ch: "+", fg: "door" },
      destructible: { hp: 9, becomes: "tile.debris" },
    },
    {
      id: "tile.openDoor",
      passable: true,
      transparent: true,
      nameKey: "tile.openDoor.name",
      glyph: { ch: "/", fg: "door" },
      destructible: { hp: 9, becomes: "tile.debris" },
    },
    {
      id: "tile.labBreach",
      passable: true,
      transparent: true,
      nameKey: "tile.debris.name",
      drag: 4,
      glyph: { ch: ":", fg: "dim" },
      stainSurface: "floor",
    },
    {
      id: "tile.lamp",
      passable: true,
      transparent: true,
      nameKey: "tile.lamp.name",
      glyph: { ch: "*", fg: "warmLight" },
      light: fixtures.lamp,
      destructible: { hp: 3, becomes: "tile.floor" },
      stainSurface: "floor",
    },
    {
      id: "tile.campfire",
      passable: false,
      transparent: true,
      nameKey: "tile.campfire.name",
      glyph: { ch: "^", fg: "fireLight" },
      light: fixtures.fire,
      stainSurface: "floor",
    },
    {
      id: "tile.psiLight",
      passable: true,
      transparent: true,
      nameKey: "tile.psiLight.name",
      glyph: { ch: "≈", fg: "psi" },
      light: fixtures.psi,
      stainSurface: "floor",
    },
    {
      ...floorTile,
      id: "tile.whiteLamp",
      light: fixtures.whiteLamp,
      hiddenLight: true,
    },
    ...overworldTiles,
    ...furnitureTiles,
    ...fittingTiles,
  ],
  fittings: fittingLetters,
  creatures,
  objects: {
    ...objects,
    ...facilityObjects,
    ...traceObjects,
    "object.facilityLever": facilityLever,
    ...guideObjects,
  },
  terminals: { ...terminals, ...facilityTerminals, ...staffTerminals },
  doorCodes: { ...doorCodes, ...facilityCodes },
  keypadLockout,
  namelessLockKey: "door.nameless.name",
  hackLevels,
  hackPrograms,
  hackWords,
  dialogs: { ...dialogs, ...chatterDialogs, ...walkieDialogs },
  people: acquaintances,
  walkie,
  chats,
  surrenderDialog: "dialog.surrender",
  sparedDialog: "dialog.spared",
  quests,
  calendar: storyStart,
  dayCycle,
  schedules,
  trade,
  brains,
  relations,
  items: { ...items, ...traceItems, ...guideItems },
  pictures,
  looks,
  memo: memoRules,
  needs,
  lighting,
  weather,
  roofs,
  noise,
  effects: { ...effects, ...woundEffects, ...needEffects },
  psiAbilities,
  progression,
  factionNames: {
    "faction.settlers": "faction.settlers.name",
    "faction.bandits": "faction.bandits.name",
    "faction.scrappers": "faction.scrappers.name",
    "faction.labSecurity": "faction.labSecurity.name",
  },
} as const satisfies ContentRegistry;

/** Furniture of the cover range, by the numbers of its tiles. */
export const rangeTiles = { table: 22, shelf: 33, boxes: 64, metalTable: 72 } as const;
const { table, shelf, boxes, metalTable } = rangeTiles;

/** A room to try out cover: two shooters at the far wall and something to hide behind. */
const coverRange: readonly { readonly x: number; readonly y: number; readonly tile: number }[] = [
  ...[26, 27].map((y) => ({ x: 37, y, tile: boxes })),
  ...[29, 30].map((y) => ({ x: 38, y, tile: table })),
  ...[24, 25].map((y) => ({ x: 41, y, tile: shelf })),
  ...[32, 33].map((y) => ({ x: 41, y, tile: metalTable })),
  ...[42, 43].map((x) => ({ x, y: 28, tile: table })),
  ...[25, 26].map((y) => ({ x: 46, y, tile: table })),
  ...[30, 31].map((y) => ({ x: 46, y, tile: boxes })),
  { x: 49, y: 28, tile: metalTable },
  { x: 49, y: 33, tile: boxes },
  { x: 40, y: 28, tile: lightTiles.whiteLamp },
  { x: 50, y: 29, tile: lightTiles.whiteLamp },
];

export const depot = {
  id: "location.depot",
  width: 132,
  height: 64,
  background: solid,
  outline: { tile: wall, around: [floor] },
  doors: [
    { position: { x: 26, y: 10 }, ...doorTiles, open: true },
    { position: { x: 33, y: 28 }, ...doorTiles, open: false },
    {
      position: { x: 6, y: 19 },
      ...doorTiles,
      open: false,
      locked: true,
      codeLock: {
        codeKey: depotClosetCodeKey,
        length: 4,
        look: "steel",
        titleKey: "door.depotCloset.name",
      },
    },
  ],
  player: { id: 1, templateId: "creature.courier", position: { x: 12, y: 10 } },
  actors: [
    { id: 2, templateId: "creature.rat", position: { x: 20, y: 10 } },
    { id: 3, templateId: "creature.cat", position: { x: 49, y: 10 } },
    {
      id: 4,
      templateId: "creature.bandit",
      position: { x: 81, y: 9 },
      lightSource: fixtures.carried,
    },
    { id: 6, templateId: "creature.settler", position: { x: 10, y: 16 } },
    { id: 7, templateId: "creature.banditShooter", position: { x: 88, y: 13 } },
    { id: 8, templateId: "creature.cyborg", position: { x: 115, y: 16 } },
    {
      id: 9,
      templateId: "creature.banditShooter",
      position: { x: 48, y: 25 },
      activity: "guard",
    },
    {
      id: 10,
      templateId: "creature.banditShooter",
      position: { x: 47, y: 32 },
      activity: "guard",
    },
    { id: 11, templateId: "creature.depotKeeper", position: { x: 50, y: 16 } },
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
    { templateId: "item.medkit", count: 1, position: { x: 12, y: 9 } },
    { templateId: "item.stimulant", count: 1, position: { x: 13, y: 10 } },
    { templateId: "item.rocketLauncher", count: 1, loaded: 1, position: { x: 12, y: 6 } },
    { templateId: "item.rocket", count: 2, position: { x: 10, y: 5 } },
    { templateId: "item.rocket", count: 1, position: { x: 22, y: 20 } },
    { templateId: "item.rocket", count: 1, position: { x: 24, y: 22 } },
    { templateId: "item.medkit", count: 1, position: { x: 23, y: 26 } },
    { templateId: "item.bandage", count: 2, position: { x: 6, y: 5 } },
    { templateId: "item.splint", count: 1, position: { x: 7, y: 5 } },
    { templateId: "item.analgesic", count: 1, position: { x: 8, y: 5 } },
    ...depotTools,
    ...depotWeapons,
    ...depotCharges,
    ...depotFittings,
    // Two notes about one code: only the second one tells which door it opens.
    {
      templateId: "item.fieldNote",
      count: 1,
      position: { x: 4, y: 17 },
      readable: {
        id: "depot.closet.code",
        template: "code",
        params: { code: { kind: "code", key: depotClosetCodeKey } },
      },
    },
    {
      templateId: "item.fieldNote",
      count: 1,
      position: { x: 9, y: 17 },
      readable: {
        id: "depot.closet.codePlace",
        template: "codePlace",
        params: {
          code: { kind: "code", key: depotClosetCodeKey, place: "door.depotCloset.name" },
          place: { kind: "label", key: "door.depotCloset.name" },
        },
      },
    },
    { templateId: "item.medkit", count: 1, position: { x: 5, y: 21 } },
    // Cover range: ammunition at the door, and rusty guns to try the cleaning kit on.
    { templateId: "item.ammo", count: 24, position: { x: 35, y: 25 } },
    { templateId: "item.medkit", count: 1, position: { x: 35, y: 24 } },
    { templateId: "item.pistol", count: 1, loaded: 6, age: 62, position: { x: 14, y: 6 } },
    { templateId: "item.revolver", count: 1, loaded: 4, age: 95, position: { x: 15, y: 6 } },
    { templateId: "item.cleaningKit", count: 2, position: { x: 13, y: 6 } },
    { templateId: "item.ammo", count: 12, position: { x: 7, y: 21 } },
  ],
  areas: [
    { x: 3, y: 3, width: 23, height: 16, tile: floor },
    { x: 4, y: 20, width: 5, height: 3, tile: floor },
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
    { x: 22, y: 20, width: 3, height: 7, tile: floor },
    { x: 32, y: 39, width: 23, height: 3, tile: floor },
    { x: 81, y: 19, width: 3, height: 10, tile: floor },
    { x: 86, y: 43, width: 18, height: 3, tile: floor },
    { x: 114, y: 21, width: 3, height: 14, tile: floor },
    { x: 20, y: 28, width: 13, height: 1, tile: floor },
    { x: 34, y: 23, width: 20, height: 13, tile: floor },
  ],
  features: [
    { x: 20, y: 36, tile: lightTiles.psi },
    { x: 6, y: 14, tile: lightTiles.whiteLamp },
    { x: 26, y: 9, tile: weakWall },
    { x: 23, y: 19, tile: weakWall },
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
    { x: 33, y: 28, tile: doorway },
    ...coverRange,
  ],
  // The storekeeper's own terminal: with a face and a password. The one without an owner is at
  // the warehouse of the settlement.
  terminals: [{ position: { x: 39, y: 4 }, templateId: "terminal.storekeeper" }],
} as const satisfies LocationBlueprint;
