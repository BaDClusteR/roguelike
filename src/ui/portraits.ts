import type { StaffBadge } from "../sim/world/staff-badges";
import type { ColorId } from "./terminal";

const tones: Record<StaffBadge["hair" | "skin" | "clothing"], ColorId> = {
  black: "portraitBlack",
  chestnut: "portraitChestnut",
  brown: "portraitBrown",
  copper: "portraitCopper",
  blond: "portraitBlond",
  grey: "portraitGrey",
  pale: "portraitPale",
  fair: "portraitFair",
  warm: "portraitWarm",
  tan: "portraitTan",
  bronze: "portraitBronze",
  slate: "portraitSlate",
  sage: "portraitSage",
  navy: "portraitNavy",
  linen: "portraitLinen",
  clay: "portraitClay",
};

export function faceTones({
  hair,
  skin,
  clothing,
}: Pick<StaffBadge, "hair" | "skin" | "clothing">): Readonly<Record<string, ColorId>> {
  return {
    h: tones[hair],
    s: tones[skin],
    c: tones[clothing],
    m: "portraitLip",
    e: "portraitEye",
    x: "portraitTurned",
    z: "portraitTurnedShade",
    y: "warn",
    k: "portraitEye",
    w: "item",
  };
}
