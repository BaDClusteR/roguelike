import { TICKS_PER_SECOND } from "../../sim/core/time";
import type { TileTemplate } from "../../sim/templates";
import type { Fitting } from "../../sim/world/facility";

/** Everything here has a sign on the map and a name. */
type Fixture = TileTemplate & {
  readonly nameKey: string;
  readonly glyph: { readonly ch: string; readonly fg: string };
};
type Traits = Omit<TileTemplate, "id" | "nameKey" | "glyph" | "passable" | "transparent">;

const wreck = { becomes: "tile.furnitureWreck", loudness: 8 } as const;
const shards = { becomes: "tile.glassShards", loudness: 22, shootable: true } as const;

/** Stands on the floor and can be seen over. */
function thing(name: string, ch: string, fg: string, traits: Traits = {}): Fixture {
  return {
    id: `tile.${name}`,
    nameKey: `facility.object.${name}`,
    passable: false,
    transparent: true,
    glyph: { ch, fg },
    destructible: { hp: 6, ...wreck },
    ...traits,
  };
}

/** Hides what is behind it. */
function tall(name: string, ch: string, fg: string, traits: Traits = {}): Fixture {
  return { ...thing(name, ch, fg, traits), transparent: false };
}

/** Lies underfoot. */
function underfoot(name: string, ch: string, fg: string, traits: Traits = {}): Fixture {
  return {
    id: `tile.${name}`,
    nameKey: `facility.object.${name}`,
    passable: true,
    transparent: true,
    glyph: { ch, fg },
    stainSurface: "floor",
    ...traits,
  };
}

/** Numbers of tiles are kept in saves: new ones go to the end. */
export const fittingTiles: readonly Fixture[] = [
  underfoot("furnitureWreck", "╱", "soot", { drag: 2 }),
  underfoot("glassShards", "∴", "portraitLinen", { rattle: 14 }),
  tall("shelf", "╪", "metal", {
    destructible: { hp: 6, becomes: "tile.shelfWreck", loudness: 8 },
    decay: { metal: "tile.metalShelf", wreck: "tile.shelfWreck", dust: "tile.woodDust" },
  }),
  underfoot("chair", "╥", "portraitClay"),
  underfoot("bench", "▬", "portraitClay"),
  thing("glassWall", "░", "regionWater", { destructible: { hp: 3, ...shards, fragile: true } }),
  thing("grating", "╫", "lockedMetal", { destructible: { hp: 12, ...wreck } }),
  { ...underfoot("curtain", "┆", "portraitLinen"), transparent: false },
  { ...thing("couch", "▄", "portraitSlate", { bed: true }), passable: true },
  thing("operatingTable", "▬", "portraitLinen", { cover: true }),
  underfoot("drip", "⊥", "dim"),
  thing("flasks", "δ", "techMuted", { destructible: { hp: 2, ...shards, fragile: true } }),
  thing("microscope", "¥", "dim"),
  tall("fumeHood", "∩", "regionWater", { destructible: { hp: 3, ...shards } }),
  thing("sink", "◡", "dim", {
    destructible: {
      hp: 4,
      becomes: "tile.sinkLeaking",
      loudness: 22,
      shootable: true,
      blow: { loudness: 9 },
      scatter: { tile: "tile.sinkShards", count: 3 },
    },
  }),
  underfoot("shower", "∴", "regionWater"),
  thing("stove", "▦", "lockedMetal", { cover: true }),
  tall("fridge", "▯", "portraitLinen"),
  underfoot("cable", "~", "portraitBrown"),
  tall("generatorHousing", "█", "pdaRaiderPrint", { destructible: { hp: 16, ...wreck } }),
  tall("generatorMotor", "◉", "pdaRaiderPrint", {
    destructible: { hp: 16, ...wreck },
    running: "warn",
    light: { radius: 2, intensity: 30 },
  }),
  thing("powerPanel", "ϟ", "lockedMetal", {
    flat: true,
    running: "warn",
    light: { radius: 1, intensity: 22 },
    destructible: {
      hp: 4,
      ...wreck,
      shootable: true,
      discharge: { effectId: "effect.stun" },
    },
  }),
  thing("fan", "×", "dim", {
    running: "text",
    spin: ["×", "+"],
    light: { radius: 1, intensity: 12 },
  }),
  tall("airDuct", "▓", "faint"),
  thing("watchDevice", "≡", "lockedMetal", {
    cover: true,
    running: "tech",
    light: { radius: 2, intensity: 26 },
  }),
  { ...underfoot("cargoNet", "#", "pdaRaiderPrint"), transparent: false },
  underfoot("rags", "%", "portraitClay"),
  underfoot("oldBones", "‚", "pdaRaiderKey", { rattle: 8 }),
  underfoot("emptyCan", "°", "dim", { rattle: 12 }),
  underfoot("sleepingBag", "▂", "portraitSlate"),
  underfoot("candleEnd", "'", "warmLight"),
  underfoot("planks", "=", "portraitClay"),
  underfoot("deadPlant", "♣", "portraitBrown"),
  thing("boxes", "□", "portraitBrown", { cover: true }),
  thing("sinkLeaking", "◡", "regionWater", {
    destructible: { hp: 10, ...wreck },
    leak: {
      every: 8 * TICKS_PER_SECOND,
      drips: 16,
      spills: ["tile.waterDrop", "tile.waterDrops", "tile.puddle"],
      becomes: "tile.sinkBroken",
    },
  }),
  thing("sinkBroken", "◡", "faint", { destructible: { hp: 10, ...wreck } }),
  underfoot("sinkShards", "∴", "portraitLinen", { rattle: 12 }),
  underfoot("waterDrops", ".", "rain"),
  underfoot("puddle", ".", "rain", { rattle: 9, pool: "waterPool" }),
  underfoot("waterDrop", ".", "regionWater"),
  tall("metalShelf", "╪", "lockedMetal", { destructible: { hp: 12, ...wreck } }),
  thing("metalTable", "═", "lockedMetal", { cover: true, destructible: { hp: 12, ...wreck } }),
  underfoot("shelfWreck", "╱", "portraitClay", { drag: 2 }),
  underfoot("tableWreck", "╲", "portraitClay", { drag: 2 }),
  underfoot("woodDust", "∴", "portraitBrown"),
];

/** Letters for the plans below. */
export const fittingLetters = {
  R: "tile.shelf",
  h: "tile.chair",
  n: "tile.bench",
  g: "tile.glassWall",
  j: "tile.grating",
  c: "tile.curtain",
  b: "tile.couch",
  X: "tile.operatingTable",
  i: "tile.drip",
  m: "tile.flasks",
  u: "tile.microscope",
  H: "tile.fumeHood",
  s: "tile.sink",
  d: "tile.shower",
  K: "tile.stove",
  F: "tile.fridge",
  w: "tile.cable",
  G: "tile.generatorHousing",
  o: "tile.generatorMotor",
  q: "tile.powerPanel",
  V: "tile.fan",
  D: "tile.airDuct",
  k: "tile.watchDevice",
  N: "tile.cargoNet",
  r: "tile.rags",
  y: "tile.oldBones",
  t: "tile.emptyCan",
  z: "tile.sleepingBag",
  l: "tile.candleEnd",
  S: "tile.planks",
  P: "tile.deadPlant",
  B: "tile.boxes",
  T: "tile.facilityTable",
  A: "tile.serverRackRunning",
} as const satisfies Readonly<Record<string, TileTemplate["id"]>>;

const plant: Fitting = { at: "corner", plan: ["P"], chance: 35 };
const cans: Fitting = { at: "floor", plan: ["t"], count: 2, perArea: 30, chance: 50 };

/** What makes a kind of room look like itself. The plans are drawn with the letters above. */
export const roomFittings: Readonly<Record<string, readonly Fitting[]>> = {
  guard: [
    { at: "wall", plan: ["TkTkT", ".h.h."] },
    { at: "wall", plan: ["RRR"], chance: 60 },
    { at: "wall", plan: ["nnn"], chance: 70 },
    plant,
  ],
  armory: [
    { at: "across", plan: ["j"] },
    { at: "wall", plan: ["RR.RR.RR"], count: 2, perArea: 24 },
    { at: "middle", plan: ["TTT", ".h."], chance: 60 },
  ],
  cabin: [
    { at: "middle", plan: ["hTTh", "hTTh"], chance: 60 },
    { at: "wall", plan: ["nn"], chance: 40 },
    plant,
  ],
  lockerRoom: [
    { at: "middle", plan: ["nnnn"], count: 3, perArea: 26 },
    { at: "floor", plan: ["r"], chance: 40 },
  ],
  serviceLockerRoom: [{ at: "middle", plan: ["nnnn"], count: 2, perArea: 30 }],
  mess: [
    { at: "wall", plan: ["FFKKKTTs"] },
    { at: "middle", plan: ["hTTTh", "hTTTh"], count: 3, perArea: 34 },
    { at: "wall", plan: ["nnn"], chance: 40 },
    { at: "floor", plan: ["t"], count: 3, perArea: 24 },
    plant,
  ],
  washroom: [
    { at: "wall", plan: ["s.s.s"] },
    { at: "wall", plan: ["d.d.d", "c.c.c"], chance: 80 },
  ],
  washroomMen: [{ at: "wall", plan: ["s.s"] }],
  washroomWomen: [{ at: "wall", plan: ["s.s"] }],
  infirmary: [
    { at: "wall", plan: ["bic.bic.bic", "..c...c...c"] },
    { at: "middle", plan: ["iXX"], chance: 80 },
    { at: "wall", plan: ["sTT", "..h"] },
    { at: "wall", plan: ["RRR"], chance: 60 },
    plant,
  ],
  office: [
    { at: "middle", plan: [".h.", "TTT", "h.h"] },
    { at: "wall", plan: ["RRRRR"], count: 2, perArea: 22 },
    { at: "wall", plan: ["nnn"], chance: 40 },
    plant,
  ],
  laboratory: [
    { at: "across", plan: ["g"], chance: 45 },
    { at: "wall", plan: ["TmTuT", ".h.h."], count: 2, perArea: 26 },
    { at: "wall", plan: ["HHH"], chance: 75 },
    { at: "middle", plan: ["TXT"], chance: 40 },
    plant,
  ],
  server: [
    { at: "wall", plan: ["VV"], chance: 60 },
    { at: "trail", plan: ["w"], between: "A" },
  ],
  storage: [
    { at: "rows", plan: ["RRRRR..", ".......", "......."] },
    { at: "corner", plan: ["BB", "B."], count: 2, perArea: 30 },
  ],
  pantry: [
    { at: "wall", plan: ["RRRRRR"], count: 2, perArea: 18 },
    { at: "wall", plan: ["FFF"], chance: 70 },
    { at: "corner", plan: ["BB", "B."], chance: 70 },
    cans,
  ],
  cells: [
    { at: "wall", plan: ["b.jb.jb.jb", "..j..j..j.", "j.jj.jj.jj"] },
    { at: "floor", plan: ["y"], chance: 40 },
  ],
  generator: [
    { at: "middle", plan: ["GGGG", "oGGo"] },
    { at: "wall", plan: ["qqq"], chance: 80 },
    { at: "trail", plan: ["w"], between: "Goq" },
  ],
  switchboard: [
    { at: "wall", plan: ["qqq.qq"], count: 2, perArea: 16 },
    { at: "trail", plan: ["w"], between: "q", count: 2 },
    { at: "wall", plan: ["RR"], chance: 50 },
  ],
  ventilation: [
    { at: "wall", plan: ["DVDDVD"], count: 2, perArea: 20 },
    { at: "middle", plan: ["DDD"], chance: 60 },
  ],
  bridge: [
    { at: "wall", plan: ["kTkkTk", "h..h.."], count: 2, perArea: 24 },
    { at: "middle", plan: ["TkT", ".h."] },
    { at: "wall", plan: ["nnn"], chance: 50 },
  ],
  hold: [
    { at: "middle", plan: ["NNNN", "NBBN", "NNNN"], count: 2, perArea: 50 },
    { at: "corner", plan: ["BBB", "BB."], count: 2, perArea: 30 },
    { at: "wall", plan: ["RRRR"], chance: 50 },
  ],
  den: [
    { at: "corner", plan: ["rrr", "rr."], count: 2, perArea: 14 },
    { at: "floor", plan: ["y"], count: 4, perArea: 10 },
    { at: "floor", plan: ["t"], chance: 50 },
  ],
  cache: [
    { at: "wall", plan: ["zz"], chance: 60 },
    { at: "floor", plan: ["l"], chance: 60 },
    { at: "floor", plan: ["t"], count: 2, perArea: 10 },
  ],
  flooded: [{ at: "trail", plan: ["S"], over: "tile.facilityWater" }],
};
