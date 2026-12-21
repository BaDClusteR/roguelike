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

/**
 * Bigger heads the Courier draws in the book on a leaf of their own. Same letters as `heads`, and o
 * for a pencil line.
 */
export const sketchHeads: Readonly<Record<"short" | "long", readonly string[]>> = {
  short: [
    "............",
    "...hhhhhh...",
    "..hhhhhhhh..",
    "..hssssssh..",
    "..sesssses..",
    "..ssssssss..",
    "..ssssosss..",
    "..sssmmsss..",
    "...ssssss...",
    "....ssss....",
    "..ccossocc..",
    ".cccoccoccc.",
    "cccccccccccc",
    "cccccccccccc",
  ],
  long: [
    "....hhhh....",
    "..hhhhhhhh..",
    ".hhhsssshhh.",
    ".hhsssssshh.",
    ".hhsesseshh.",
    ".hhsssssshh.",
    ".hhsssosshh.",
    ".hhssmmsshh.",
    ".hhhssssshh.",
    "..hhhsshhh..",
    "..ccossocc..",
    ".cccoccoccc.",
    "cccccccccccc",
    "cccccccccccc",
  ],
};
