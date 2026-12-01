import type { BloodColor } from "../sim/state/blood";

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
  "bloodPool",
  "soot",
  "smoke",
  "bleedingTint",
  "poisonTint",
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
export const bloodTones: Readonly<Partial<Record<BloodColor, { fg: ColorId; bg: ColorId }>>> = {
  "blood.red": { fg: "danger", bg: "bloodPool" },
};
const knownColors: ReadonlySet<string> = new Set(colorRoles);

export const coldLightTheme: Theme = {
  background: "#030608",
  panel: "#10171d",
  selection: "#1f2b34",
  text: "#cbd6dc",
  dim: "#82929c",
  faint: "#45545e",
  wall: "#94a5b0",
  floor: "#607382",
  memory: "#111a21",
  metal: "#a8714c",
  door: "#b39a6e",
  plant: "#5f8a6a",
  item: "#e0dfb6",
  hero: "#f2f8f8",
  neutral: "#88b4d6",
  hostile: "#e5604d",
  lurk: "#7a3d38",
  danger: "#d13a36",
  bloodPool: "#321619",
  soot: "#26282a",
  smoke: "#687177",
  bleedingTint: "#a42024",
  poisonTint: "#287743",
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

export const dustAndAmberTheme: Theme = {
  background: "#030608",
  panel: "#181610",
  selection: "#3a3020",
  text: "#d9ceb8",
  dim: "#9a8f7a",
  faint: "#5a5244",
  wall: "#a39883",
  floor: "#6b6252",
  memory: "#252018",
  metal: "#b0703f",
  door: "#c49a5a",
  plant: "#8d8a4e",
  item: "#e3d9a6",
  hero: "#fbf3df",
  neutral: "#9db08a",
  hostile: "#dc5a3e",
  lurk: "#7a3a2c",
  danger: "#c8372d",
  bloodPool: "#341914",
  soot: "#302c28",
  smoke: "#776e63",
  bleedingTint: "#a42024",
  poisonTint: "#287743",
  warn: "#d98a3a",
  ok: "#8fae7c",
  tech: "#ffb000",
  techDim: "#573c0c",
  techBg: "#1a1205",
  lit: "#c2a468",
  glow: "#2b2010",
  psi: "#b48cff",
  psiDim: "#58438c",
  psiGlow: "#1e1730",
};

export function blendThemes(from: Theme, to: Theme, part: number): Theme {
  if (part <= 0 || from === to) {
    return from;
  }
  if (part >= 1) {
    return to;
  }
  const mix = (a: string, b: string) => {
    if (!/^#[0-9a-f]{6}$/iu.test(a) || !/^#[0-9a-f]{6}$/iu.test(b)) {
      return part < 0.5 ? a : b;
    }
    return (
      "#" +
      [1, 3, 5]
        .map((offset) => {
          const left = Number.parseInt(a.slice(offset, offset + 2), 16);
          const right = Number.parseInt(b.slice(offset, offset + 2), 16);
          return Math.round(left + (right - left) * part)
            .toString(16)
            .padStart(2, "0");
        })
        .join("")
    );
  };
  return Object.fromEntries(colorRoles.map((role) => [role, mix(from[role], to[role])])) as Theme;
}

export function isColorId(role: string | undefined): role is ColorId {
  return role !== undefined && knownColors.has(role);
}
