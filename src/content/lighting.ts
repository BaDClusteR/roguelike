import type { LightingRules, LightSource } from "../sim/rules/light";

export const lighting = {
  minimum: 18,
  silhouetteRadius: 8,
  outdoor: { morning: 68, day: 100, evening: 22, night: 0 },
  terminal: { radius: 4, intensity: 76 },
} as const satisfies LightingRules;

export const fixtures = {
  lamp: { radius: 7, intensity: 100, kind: "warm" },
  whiteLamp: { radius: 7, intensity: 100, kind: "white" },
  fire: { radius: 7, intensity: 100, kind: "fire" },
  psi: { radius: 6, intensity: 86, kind: "psi" },
  carried: { radius: 5, intensity: 72, nightOnly: true },
  flashlight: { radius: 9, intensity: 100, kind: "flashlight" },
} as const satisfies Record<string, LightSource>;

export const lightTiles = { lamp: 10, fire: 11, psi: 12, whiteLamp: 13 } as const;
