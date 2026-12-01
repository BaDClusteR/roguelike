import type { ProgressionRules } from "../sim/state/progression";

export const progression = {
  thresholds: [0, 50, 130, 250, 420, 650, 950, 1330, 1800, 2380],
  pointsPerLevel: 2,
  discoveryXp: {
    "location.settlement": 15,
    "location.wastes": 20,
    "location.cave.1": 25,
    "location.cave.2": 30,
    "location.cave.3": 35,
    "location.lab.1": 30,
    "location.lab.2": 40,
  },
} as const satisfies ProgressionRules;
