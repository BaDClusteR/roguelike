import { expect, it } from "vitest";
import { MemoryTerminal } from "../memory-terminal";
import { enlargePicture, drawPicture, pictureSize } from "./picture";

const tones = { a: "metal", b: "item", z: "no such role" };

it("packs two dot rows of a picture into one terminal row", () => {
  const rows = ["a.b.", ".ab.", "aaz.", "...."];
  expect(pictureSize(rows)).toEqual({ width: 4, height: 2 });
  expect(pictureSize([...rows, "a"])).toEqual({ width: 4, height: 3 });

  const term = new MemoryTerminal(6, 3);
  drawPicture(term, 1, 1, rows, tones, "panel");
  term.flush();

  expect(term.toText()).toBe(["", " ▀▀▀", " ▀▀"].join("\n"));
  // Upper dot, lower dot, both dots.
  expect(term.cellAt(1, 1)).toMatchObject({ fg: "metal", bg: "panel" });
  expect(term.cellAt(2, 1)).toMatchObject({ fg: "panel", bg: "metal" });
  expect(term.cellAt(3, 1)).toMatchObject({ fg: "item", bg: "item" });
  // An empty cell stays untouched, as does a letter without a known color role.
  expect(term.cellAt(4, 1)).toBeUndefined();
  expect(term.cellAt(3, 2)).toBeUndefined();
});

it("enlarges a picture dot by dot", () => {
  expect(enlargePicture(["a.", ".b"], 2)).toEqual(["aa..", "aa..", "..bb", "..bb"]);
});
