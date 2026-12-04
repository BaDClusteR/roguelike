import type { NoiseRules } from "../sim/rules/noise";

export const noise = {
  loudness: {
    step: 5,
    melee: 5,
    door: 14,
    shout: 22,
    shot: 24,
    impact: 6,
    alarm: 36,
    blast: 86,
    decoy: 24,
  },
  hearing: 4,
  doorLoss: 12,
  wake: 9,
} as const satisfies NoiseRules;
