const colorRoles = [
  "background",
  "panel",
  "selection",
  "text",
  "dim",
  "faint",
  "wall",
  "floor",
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
  "warn",
  "ok",
  "tech",
  "techDim",
  "techBg",
  "lit",
  "glow",
  "psi",
  "psiDim",
  "psiGlow",
] as const;

export type ColorId = (typeof colorRoles)[number];
export type Theme = Readonly<Record<ColorId, string>>;
const knownColors: ReadonlySet<string> = new Set(colorRoles);

export const coldLightTheme: Theme = {
  background: "#0b1014",
  panel: "#131b21",
  selection: "#1f2b34",
  text: "#cbd6dc",
  dim: "#82929c",
  faint: "#45545e",
  wall: "#8a9aa6",
  floor: "#4d5d68",
  memory: "#33414a",
  metal: "#a8714c",
  door: "#b39a6e",
  plant: "#5f8a6a",
  item: "#e0dfb6",
  hero: "#f2f8f8",
  neutral: "#88b4d6",
  hostile: "#e5604d",
  lurk: "#7a3d38",
  danger: "#d13a36",
  warn: "#dca545",
  ok: "#7ac48a",
  tech: "#4ff0a8",
  techDim: "#124a30",
  techBg: "#05140e",
  lit: "#a6c9a8",
  glow: "#10281e",
  psi: "#cf73ff",
  psiDim: "#5e2f85",
  psiGlow: "#1d1230",
};

export function isColorId(role: string | undefined): role is ColorId {
  return role !== undefined && knownColors.has(role);
}
