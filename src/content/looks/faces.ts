import type { Face } from "../../sim/templates";

/**
 * Heads of people for badges and cards. Letters: h — hair, s — skin, c — clothing, m — lips, e — eyes; for the rest see `faceTones`
 * in src/ui/portraits.ts.
 */
export const heads: Readonly<Record<Face["head"], readonly string[]>> = {
  short: [
    "........",
    "..hhhh..",
    ".hssssh.",
    ".sesses.",
    ".ssssss.",
    ".ssmmss.",
    "..ssss..",
    ".ccsscc.",
    "cccccccc",
    "cccccccc",
  ],
  long: [
    "..hhhh..",
    ".hhhhhh.",
    "hhsssshh",
    "hsessesh",
    "hssssssh",
    "hssmmssh",
    "hhsssshh",
    "hccsscch",
    "cccccccc",
    "cccccccc",
  ],
  // Hair and clothing stay from the person, everything else has changed.
  turned: [
    "...hxxxh....",
    "..hxxxxxxh..",
    "..xxxxxxxxx.",
    ".xxzzxxxxkx.",
    ".xzyzxxxxkx.",
    ".xxzxkkkkxx.",
    "..xxwkwkwx..",
    "ccxxkkkkxxcc",
    "cccxxzzxxccc",
    "czccxxxxcczc",
  ],
};
