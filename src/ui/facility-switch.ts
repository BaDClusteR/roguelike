import { facilitySwitchName } from "../sim/world/facility";

export function facilitySwitchAppearance(on: boolean, lamp = false) {
  return {
    ch: on ? "/" : "\\",
    fg: on ? "tech" : "metal",
    nameKey: facilitySwitchName(on, lamp),
  } as const;
}
