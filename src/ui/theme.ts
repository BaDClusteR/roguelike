import type { BloodColor } from "../sim/state/blood";

const routePalette = {
  routeMain: "#35ff62",
  routeNear: "#4fad55",
  routeLime: "#87b344",
  routeYellow: "#c4bd43",
  routeGold: "#e8ae3e",
  routeOrange: "#ee813a",
  routeEmber: "#ef5537",
  routeFar: "#f33236",
  routeReturn: "#ee518d",
} as const;

const colorRoles = [
  ...(Object.keys(routePalette) as (keyof typeof routePalette)[]),
  "background",
  "panel",
  "selection",
  "text",
  "dim",
  "faint",
  "wall",
  "floor",
  "regionPlain",
  "regionForest",
  "regionHill",
  "regionWater",
  "regionRuin",
  "regionRoad",
  "memory",
  "metal",
  "door",
  "plant",
  "item",
  "hero",
  "neutral",
  "hostile",
  "lurk",
  "danger",
  "bloodPool",
  "bloodResidue",
  "soot",
  "smoke",
  "flareLight",
  "bleedingTint",
  "poisonTint",
  "warn",
  "ok",
  "tech",
  "techDim",
  "techBg",
  "powerOff",
  "lit",
  "glow",
  "terminalLight",
  "corpse",
  "techMuted",
  "wreckLoot",
  "wreck",
  "skeletonLoot",
  "skeleton",
  "corpseLoot",
  "whiteLight",
  "warmLight",
  "warmGlow",
  "fireLight",
  "fireGlow",
  "restDark",
  "keypadGreenOff",
  "keypadSegment",
  "terminalError",
  "terminalDialog",
  "keypadRedOff",
  "keypadAmberOff",
  "psi",
  "psiDim",
  "psiGlow",
] as const;

export type ColorId = (typeof colorRoles)[number];
export type Theme = Readonly<Record<ColorId, string>>;
export const bloodTones: Readonly<
  Partial<Record<BloodColor, { fg: ColorId; bg: ColorId; residue: ColorId }>>
> = {
  "blood.red": { fg: "danger", bg: "bloodPool", residue: "bloodResidue" },
};
const knownColors: ReadonlySet<string> = new Set(colorRoles);

export const coldLightTheme: Theme = {
  ...routePalette,
  background: "#030608",
  panel: "#10171d",
  selection: "#1f2b34",
  text: "#cbd6dc",
  dim: "#82929c",
  faint: "#45545e",
  wall: "#94a5b0",
  floor: "#607382",
  regionPlain: "#849467",
  regionForest: "#528465",
  regionHill: "#ae9680",
  regionWater: "#427ea4",
  regionRuin: "#857e87",
  regionRoad: "#ceb68a",
  memory: "#111a21",
  metal: "#a8714c",
  door: "#b39a6e",
  plant: "#5f8a6a",
  item: "#e0dfb6",
  hero: "#f2f8f8",
  neutral: "#88b4d6",
  hostile: "#e5604d",
  lurk: "#394043",
  danger: "#d13a36",
  bloodPool: "#321619",
  bloodResidue: "#633437",
  soot: "#26282a",
  smoke: "#687177",
  flareLight: "#e34d38",
  bleedingTint: "#a42024",
  poisonTint: "#287743",
  warn: "#dca545",
  ok: "#7ac48a",
  tech: "#4ff0a8",
  techDim: "#124a30",
  techBg: "#05140e",
  powerOff: "#4e8bd1",
  lit: "#a6c9a8",
  glow: "#10281e",
  terminalLight: "#6dffd0",
  corpse: "#742632",
  techMuted: "#349a71",
  wreckLoot: "#b2cfeb",
  wreck: "#697c8c",
  skeletonLoot: "#ffffff",
  skeleton: "#adb1b4",
  corpseLoot: "#c5434d",
  whiteLight: "#f0f3f6",
  warmLight: "#f7d9a0",
  warmGlow: "#352718",
  fireLight: "#ffb65a",
  fireGlow: "#59281c",
  restDark: "#000000",
  keypadGreenOff: "#102d20",
  keypadSegment: "#91ffd0",
  terminalError: "#da9290",
  terminalDialog: "#3a191b",
  keypadRedOff: "#462121",
  keypadAmberOff: "#4b391e",
  psi: "#cf73ff",
  psiDim: "#5e2f85",
  psiGlow: "#1d1230",
};

export const dustAndAmberTheme: Theme = {
  ...routePalette,
  background: "#030608",
  panel: "#181610",
  selection: "#3a3020",
  text: "#d9ceb8",
  dim: "#9a8f7a",
  faint: "#5a5244",
  wall: "#a39883",
  floor: "#6b6252",
  regionPlain: "#849467",
  regionForest: "#528465",
  regionHill: "#ae9680",
  regionWater: "#427ea4",
  regionRuin: "#857e87",
  regionRoad: "#ceb68a",
  memory: "#252018",
  metal: "#b0703f",
  door: "#c49a5a",
  plant: "#8d8a4e",
  item: "#e3d9a6",
  hero: "#fbf3df",
  neutral: "#9db08a",
  hostile: "#dc5a3e",
  lurk: "#423d35",
  danger: "#c8372d",
  bloodPool: "#341914",
  bloodResidue: "#65362f",
  soot: "#302c28",
  smoke: "#776e63",
  flareLight: "#e34d38",
  bleedingTint: "#a42024",
  poisonTint: "#287743",
  warn: "#d98a3a",
  ok: "#8fae7c",
  tech: "#ffb000",
  techDim: "#573c0c",
  techBg: "#1a1205",
  powerOff: "#4e8bd1",
  lit: "#c2a468",
  glow: "#2b2010",
  terminalLight: "#6dffd0",
  corpse: "#742632",
  techMuted: "#349a71",
  wreckLoot: "#b2cfeb",
  wreck: "#697c8c",
  skeletonLoot: "#ffffff",
  skeleton: "#adb1b4",
  corpseLoot: "#c5434d",
  whiteLight: "#f0f3f6",
  warmLight: "#f7d9a0",
  warmGlow: "#352718",
  fireLight: "#ffb65a",
  fireGlow: "#59281c",
  restDark: "#000000",
  keypadGreenOff: "#102d20",
  keypadSegment: "#91ffd0",
  terminalError: "#da9290",
  terminalDialog: "#3a191b",
  keypadRedOff: "#462121",
  keypadAmberOff: "#4b391e",
  psi: "#b48cff",
  psiDim: "#58438c",
  psiGlow: "#1e1730",
};

function mixColors(from: string, to: string, part: number): string {
  if (!/^#[0-9a-f]{6}$/iu.test(from) || !/^#[0-9a-f]{6}$/iu.test(to)) {
    return part < 0.5 ? from : to;
  }
  return (
    "#" +
    [1, 3, 5]
      .map((offset) => {
        const left = Number.parseInt(from.slice(offset, offset + 2), 16);
        const right = Number.parseInt(to.slice(offset, offset + 2), 16);
        return Math.round(left + (right - left) * part)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}

export function blendThemes(from: Theme, to: Theme, part: number): Theme {
  if (part <= 0 || from === to) {
    return from;
  }
  if (part >= 1) {
    return to;
  }
  return Object.fromEntries(
    colorRoles.map((role) => [role, mixColors(from[role], to[role], part)]),
  ) as Theme;
}

// The warm-room theme is Cold Light moved toward Dust and Amber, each role by its own share.
// The world changes temperature, the interface barely moves, and anything powered or psionic
// keeps its exact color, so those meanings read the same in every room.
const WORLD_SHIFT = 0.95;
const INTERFACE_SHIFT = 0.4;
const CREATURE_SHIFT = 0.4;
const FIXED = 0;

const hearthShift: Readonly<Record<ColorId, number>> = {
  routeMain: FIXED,
  routeNear: FIXED,
  routeLime: FIXED,
  routeYellow: FIXED,
  routeGold: FIXED,
  routeOrange: FIXED,
  routeEmber: FIXED,
  routeFar: FIXED,
  routeReturn: FIXED,
  background: FIXED,
  panel: INTERFACE_SHIFT,
  selection: INTERFACE_SHIFT,
  text: INTERFACE_SHIFT,
  dim: INTERFACE_SHIFT,
  faint: INTERFACE_SHIFT,
  wall: WORLD_SHIFT,
  floor: WORLD_SHIFT,
  regionPlain: FIXED,
  regionForest: FIXED,
  regionHill: FIXED,
  regionWater: FIXED,
  regionRuin: FIXED,
  regionRoad: FIXED,
  memory: WORLD_SHIFT,
  metal: WORLD_SHIFT,
  door: WORLD_SHIFT,
  plant: WORLD_SHIFT,
  item: WORLD_SHIFT,
  hero: WORLD_SHIFT,
  neutral: CREATURE_SHIFT,
  hostile: CREATURE_SHIFT,
  lurk: CREATURE_SHIFT,
  danger: INTERFACE_SHIFT,
  bloodPool: WORLD_SHIFT,
  bloodResidue: WORLD_SHIFT,
  soot: WORLD_SHIFT,
  smoke: WORLD_SHIFT,
  flareLight: 0,
  bleedingTint: FIXED,
  poisonTint: FIXED,
  warn: INTERFACE_SHIFT,
  ok: INTERFACE_SHIFT,
  tech: FIXED,
  techDim: FIXED,
  techBg: FIXED,
  powerOff: FIXED,
  lit: FIXED,
  glow: FIXED,
  terminalLight: FIXED,
  corpse: FIXED,
  techMuted: FIXED,
  wreckLoot: FIXED,
  wreck: FIXED,
  skeletonLoot: FIXED,
  skeleton: FIXED,
  corpseLoot: FIXED,
  whiteLight: FIXED,
  warmLight: FIXED,
  warmGlow: FIXED,
  fireLight: FIXED,
  fireGlow: FIXED,
  restDark: FIXED,
  keypadGreenOff: FIXED,
  keypadSegment: FIXED,
  terminalError: FIXED,
  terminalDialog: FIXED,
  keypadRedOff: FIXED,
  keypadAmberOff: FIXED,
  psi: FIXED,
  psiDim: FIXED,
  psiGlow: FIXED,
};

export const hearthTheme: Theme = {
  ...(Object.fromEntries(
    colorRoles.map((role) => [
      role,
      mixColors(coldLightTheme[role], dustAndAmberTheme[role], hearthShift[role]),
    ]),
  ) as Theme),
  // Remembered cells keep the darkness of Cold Light; only their temperature changes.
  memory: "#1c1812",
};

export function isColorId(role: string | undefined): role is ColorId {
  return role !== undefined && knownColors.has(role);
}
