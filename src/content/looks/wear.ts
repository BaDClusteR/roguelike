import type { WearSet } from "../../sim/templates";

/**
 * Armor on the portrait of the Courier.
 *
 * A cut is a layer over the picture `courier`: 1 is the material, 2 its shade, 3 a small
 * detail, "." leaves what is below, "_" takes it away. An item names its cut and paints it
 * with color roles, so a new armor needs one line and no new drawing. Without a line it takes
 * the cut by the parts of the body it covers, and the color of its sign on the map.
 */
export const wear: WearSet = {
  cuts: {
    helmet: [
      "...111111...",
      "..11311112..",
      ".1131111122.",
      ".2222222222.",
      "..2......2..",
      "............",
      "............",
      "............",
      "............",
      "............",
    ],
    vest: [
      "............",
      "............",
      "............",
      "............",
      "............",
      "............",
      "............",
      "............",
      "..11....11..",
      ".1312..2131.",
    ],
    jacket: [
      "............",
      "............",
      "............",
      "............",
      "............",
      "............",
      "............",
      "..2......2..",
      ".112....211.",
      "11312..21311",
    ],
    plate: [
      "............",
      "............",
      "............",
      "............",
      "............",
      "............",
      ".2........2.",
      "111......111",
      "1131....1311",
      "112111111211",
    ],
  },
  items: {
    "item.helmet": { cut: "helmet", tones: { 1: "wreck", 2: "faint", 3: "lockedMetal" } },
    "item.vest": { cut: "vest", tones: { 1: "dim", 2: "faint", 3: "lockedMetal" } },
    "item.jacket": { cut: "jacket", tones: { 1: "portraitChestnut", 2: "soot", 3: "metal" } },
  },
};
