import type { ContentRegistry } from "../sim/templates";
import type { CodeLock, KeypadLook } from "../sim/security/types";
import type { DeepReadonly } from "../sim/state/readonly";
import type { CoreState, LocationState } from "../sim/state/state";
import type { ColorId } from "./terminal";
import { stream } from "./screens/blood-dots";

interface LookStyle {
  readonly body: ColorId;
  readonly light: ColorId;
  readonly dark: ColorId;
  readonly key: ColorId;
  readonly keyLight: ColorId;
  readonly keyDark: ColorId;
  readonly print: ColorId;
  readonly on: ColorId;
  readonly off: ColorId;
  readonly glass: ColorId;
  readonly wire: ColorId;
  readonly screws: boolean;
  /** From the youngest lock of this kind to the oldest one. */
  readonly age: readonly [number, number];
}

export const keypadStyles: Readonly<Record<KeypadLook, LookStyle>> = {
  steel: {
    body: "padSteelBody",
    light: "padSteelLight",
    dark: "padSteelDark",
    key: "padSteelKey",
    keyLight: "padSteelKeyLight",
    keyDark: "padSteelKeyDark",
    print: "padSteelPrint",
    on: "padSteelOn",
    off: "padSteelOff",
    glass: "padSteelGlass",
    wire: "padSteelWire",
    screws: true,
    age: [0.3, 0.85],
  },
  lab: {
    body: "padLabBody",
    light: "padLabLight",
    dark: "padLabDark",
    key: "padLabKey",
    keyLight: "padLabKeyLight",
    keyDark: "padLabKeyDark",
    print: "padLabPrint",
    on: "tech",
    off: "padLabOff",
    glass: "techBg",
    wire: "padLabWire",
    screws: false,
    age: [0.05, 0.22],
  },
  patched: {
    body: "padPatchedBody",
    light: "padPatchedLight",
    dark: "padPatchedDark",
    key: "padPatchedKey",
    keyLight: "padPatchedKeyLight",
    keyDark: "padPatchedKeyDark",
    print: "padPatchedPrint",
    on: "padPatchedOn",
    off: "padPatchedOff",
    glass: "padPatchedGlass",
    wire: "padPatchedWire",
    screws: true,
    age: [0.7, 1],
  },
};

export function keypadLook(
  content: ContentRegistry,
  core: DeepReadonly<CoreState>,
  location: DeepReadonly<LocationState>,
  lock: CodeLock,
): KeypadLook {
  const source = core.world?.locations[location.id]?.source;
  const theme = source && "theme" in source ? content.generationThemes?.[source.theme] : undefined;
  return lock.look ?? theme?.keypad ?? "steel";
}

const OLD = 0.72;

/** What years have done to this very lock. */
export interface KeypadPast {
  readonly age: number;
  /** Keys without caps: their contacts still work. */
  readonly torn: ReadonlySet<number>;
  /** The wire goes around the case, starting this many rows from its top. */
  readonly wire?: number;
  readonly tape: boolean;
  /** One segment of this digit hardly glows. */
  readonly weak?: number;
  readonly lostScrew?: number;
}

export function keypadPast(look: KeypadLook, seed: string): KeypadPast {
  const unit = stream(seed, "keypad.age");
  const [from, to] = keypadStyles[look].age;
  const age = from + unit() * (to - from);
  const torn = new Set<number>();
  if (age > OLD) {
    const count = unit() < (age - OLD) * 2.4 ? 2 : 1;
    while (torn.size < count) {
      torn.add(Math.floor(unit() * 10));
    }
  }
  const weak = Math.floor(unit() * 4);
  const screw = Math.floor(unit() * 4);
  return {
    age,
    torn,
    tape: age > 0.82 && unit() < 0.75,
    ...(age > OLD && { wire: 2 + Math.floor(unit() * 4) }),
    ...(age > 0.86 && { weak }),
    ...(unit() < age * 0.7 && { lostScrew: screw }),
  };
}

/** How well the hero sees that some keys are worn more than others: from 0 to 1. */
export function wornVisibility(attention: number): number {
  return Math.max(0, Math.min(1, (attention - 6) / 6));
}
