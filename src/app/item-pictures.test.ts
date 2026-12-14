import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { MemoryTerminal } from "../ui/memory-terminal";
import { isColorId } from "../ui/theme";
import { drawPicture, pictureSize } from "../ui/widgets/picture";

const { pictures, items } = depotContent;

it("has a well-formed picture for every item", () => {
  expect(Object.values(pictures.tones).filter((role) => !isColorId(role))).toEqual([]);
  expect(Object.keys(items).filter((id) => !Object.hasOwn(pictures.items, id))).toEqual([]);
  expect(Object.keys(pictures.items).filter((id) => !Object.hasOwn(items, id))).toEqual([]);

  const letters = new Set([".", ...Object.keys(pictures.tones)]);
  for (const [id, rows = []] of Object.entries(pictures.items)) {
    const { width, height } = pictureSize(rows);
    expect(rows.length % 2, id).toBe(0);
    expect(width, id).toBeLessThanOrEqual(24);
    expect(height, id).toBeLessThanOrEqual(6);
    expect(
      rows.filter((row) => row.length !== width || [...row].some((ch) => !letters.has(ch))),
      id,
    ).toEqual([]);
  }
});

it("draws an item picture with the colors of its tones", () => {
  const term = new MemoryTerminal(24, 2);
  drawPicture(term, 0, 0, pictures.items["item.knife"] ?? [], pictures.tones);
  term.flush();

  expect(term.toText()).toMatchInlineSnapshot(`
    " ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
     ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀"
  `);
  expect(term.toColorMap()).toMatchInlineSnapshot(`
    ". 7*background/metal background/faint 12*text/dim text/background 2*.
    . 7*metal/background faint/background dim/faint 9*dim/background 5*."
  `);
});
