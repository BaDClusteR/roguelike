import { TICKS_PER_SECOND } from "../sim/core/time";
import type { ContentRegistry, EffectTemplate } from "../sim/templates";
import type { EffectId } from "../sim/state/effects";
import type { WoundProfile } from "../sim/state/wounds";

const minute = 60 * TICKS_PER_SECOND;
export const recovery = {
  interval: 2 * minute,
  heavyLimit: 60,
  lightWound: 120 * minute,
  treatedWound: 240 * minute,
  rest: minute,
  restRate: 4,
} as const;

export const bodies = {
  "body.human": [
    {
      id: "head",
      nameKey: "zone.head",
      weight: 12,
      aimPenalty: 25,
      injury: "effect.woundHead",
      side: "north",
    },
    {
      id: "torso",
      nameKey: "zone.torso",
      weight: 44,
      aimPenalty: 8,
      injury: "effect.woundTorso",
      side: "east",
    },
    {
      id: "arm",
      limb: "hands",
      nameKey: "zone.arm",
      weight: 22,
      aimPenalty: 16,
      injury: "effect.woundArm",
      side: "west",
    },
    {
      id: "leg",
      limb: "feet",
      nameKey: "zone.leg",
      weight: 22,
      aimPenalty: 14,
      injury: "effect.woundLeg",
      side: "south",
    },
  ],
  "body.mutant": [
    {
      id: "head",
      nameKey: "zone.head",
      weight: 10,
      aimPenalty: 24,
      injury: "effect.woundHead",
      weakness: "weak",
      side: "north",
    },
    {
      id: "torso",
      nameKey: "zone.torso",
      weight: 50,
      aimPenalty: 8,
      armor: 2,
      injury: "effect.woundTorso",
      weakness: "armored",
      side: "east",
    },
    {
      id: "arm",
      limb: "hands",
      nameKey: "zone.arm",
      weight: 20,
      aimPenalty: 15,
      injury: "effect.woundArm",
      side: "west",
    },
    {
      id: "leg",
      limb: "feet",
      nameKey: "zone.leg",
      weight: 20,
      aimPenalty: 14,
      injury: "effect.woundLeg",
      side: "south",
    },
  ],
  "body.beast": [
    {
      id: "head",
      nameKey: "zone.head",
      weight: 15,
      aimPenalty: 22,
      injury: "effect.woundHead",
      side: "north",
    },
    {
      id: "body",
      nameKey: "zone.body",
      weight: 50,
      aimPenalty: 8,
      injury: "effect.woundTorso",
      side: "east",
    },
    {
      id: "paws",
      limb: "feet",
      nameKey: "zone.paws",
      weight: 35,
      aimPenalty: 15,
      injury: "effect.woundPaw",
      side: "south",
    },
  ],
  "body.machine": [
    {
      id: "sensor",
      nameKey: "zone.sensor",
      weight: 10,
      aimPenalty: 27,
      injury: "effect.woundSensor",
      weakness: "weak",
      side: "north",
    },
    {
      id: "hull",
      nameKey: "zone.hull",
      weight: 48,
      aimPenalty: 8,
      armor: 3,
      weakness: "armored",
      injury: "effect.woundHull",
      side: "east",
    },
    {
      id: "manipulator",
      limb: "hands",
      nameKey: "zone.manipulator",
      weight: 22,
      aimPenalty: 17,
      injury: "effect.woundArm",
      side: "west",
    },
    {
      id: "chassis",
      limb: "feet",
      nameKey: "zone.chassis",
      weight: 20,
      aimPenalty: 16,
      injury: "effect.woundLeg",
      side: "south",
    },
  ],
  "body.small": [{ id: "body", nameKey: "zone.body", weight: 100, aimPenalty: 0, side: "east" }],
} as const satisfies NonNullable<ContentRegistry["bodies"]>;

function wound(
  name: string,
  hint: string,
  treatment: WoundProfile["treatment"],
  light: WoundProfile["light"],
  heavy: WoundProfile["heavy"],
): EffectTemplate {
  return {
    nameKey: name,
    duration: recovery.lightWound,
    kind: "debuff",
    stacking: { kind: "refresh" },
    wound: { treatment, hintKey: hint, light, heavy },
  };
}

export const woundEffects = {
  "effect.woundHead": wound(
    "wound.head",
    "wound.hint.head",
    "bandage",
    { stagger: true },
    { stagger: true, hit: 18, sight: 5 },
  ),
  "effect.woundTorso": wound(
    "wound.torso",
    "wound.hint.torso",
    "bandage",
    { bleeding: "timed" },
    { bleeding: "persistent" },
  ),
  "effect.woundArm": wound(
    "wound.arm",
    "wound.hint.arm",
    "splint",
    { hit: 8 },
    { hit: 18, blockedGrip: true },
  ),
  "effect.woundLeg": wound(
    "wound.leg",
    "wound.hint.leg",
    "splint",
    { speed: 80, noChase: true },
    { speed: 50, noChase: true, blockedLeap: true },
  ),
  "effect.woundPaw": wound(
    "wound.paw",
    "wound.hint.leg",
    "splint",
    { speed: 80, noChase: true, blockedLeap: true },
    { speed: 50, noChase: true, blockedLeap: true },
  ),
  "effect.woundSensor": wound(
    "wound.sensor",
    "wound.hint.sensor",
    "bandage",
    { hit: 10, sight: 2 },
    { hit: 25, sightCap: 1 },
  ),
  "effect.woundHull": wound(
    "wound.hull",
    "wound.hint.hull",
    "bandage",
    { speed: 90 },
    { speed: 70 },
  ),
  "effect.analgesic": {
    nameKey: "effect.analgesic.name",
    descriptionKey: "effect.analgesic.description",
    kind: "buff",
    duration: 10 * minute,
    stacking: { kind: "refresh" },
    suppressesWounds: true,
  },
} as const satisfies Readonly<Record<EffectId, EffectTemplate>>;
