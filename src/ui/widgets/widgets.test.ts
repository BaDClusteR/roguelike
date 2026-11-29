import { expect, it } from "vitest";
import { MemoryTerminal } from "../memory-terminal";
import { drawBar, healthColor } from "./bar";
import { fill, frame } from "./box";
import { SelectionList } from "./selection-list";
import { print, wrapText } from "./text";

it.each([
  [100, "ok", 10],
  [60, "ok", 6],
  [59, "warn", 6],
  [30, "warn", 3],
  [29, "danger", 3],
  [1, "danger", 1],
  [0, "danger", 0],
])("draws a proportional health bar at %s percent", (hp, role, length) => {
  const term = new MemoryTerminal(10, 1);
  const color = healthColor(hp, 100);
  expect(color).toBe(role);
  drawBar(term, 0, 0, 10, hp, 100, color, "panel");
  term.flush();
  expect(term.toText()).toBe("━━━━━━━━━━");
  expect(Array.from({ length: 10 }, (_, x) => term.cellAt(x, 0)?.fg)).toEqual([
    ...Array(length).fill(role),
    ...Array(10 - length).fill("faint"),
  ]);
});

it("paints a frame and fills its interior with the panel color", () => {
  const term = new MemoryTerminal(12, 5);
  const box = { x: 1, y: 0, width: 10, height: 5 };
  fill(term, box, "panel");
  frame(term, box, "faint", "panel");
  print(term, 3, 2, "Text", "text", "panel");
  term.flush();

  expect(term.toText()).toMatchInlineSnapshot(`
    " ┌────────┐
     │        │
     │ Text   │
     │        │
     └────────┘"
  `);
  expect(term.cellAt(2, 2)).toEqual({ ch: " ", fg: "text", bg: "panel" });
  expect(term.cellAt(1, 2)).toEqual({ ch: "│", fg: "faint", bg: "panel" });
});

it("wraps words, retains blank lines and splits a word that exceeds the width", () => {
  const term = new MemoryTerminal(8, 6);
  const lines = wrapText("One two  three\r\n\r\nabcdefghijk end", 8);
  lines.forEach((line, i) => print(term, 0, i, line, "text"));
  term.flush();

  expect(term.toText()).toMatchInlineSnapshot(`
    "One two
    three

    abcdefgh
    ijk end
    "
  `);
  expect(wrapText("abc", 0)).toEqual([]);
  expect(wrapText("a 😀b", 2)).toEqual(["a", "😀b"]);
});

it("scrolls to follow the cursor and skips disabled rows", () => {
  const term = new MemoryTerminal(12, 3);
  const area = { x: 0, y: 0, width: 12, height: 3 };
  const list = new SelectionList([
    { label: "One" },
    { label: "Locked", disabled: true },
    { label: "Three" },
    { label: "Four" },
    { label: "Five" },
  ]);
  expect(list.selectRow(1)).toBe(false);
  list.move(1, area.height);
  expect(list.selected).toBe(2);
  list.move(1, area.height);
  list.render(term, area);
  term.flush();

  expect(term.toText()).toMatchInlineSnapshot(`
    "  Locked
      Three
    › Four"
  `);
  expect(term.cellAt(2, 0)?.fg).toBe("dim");
  expect(term.cellAt(11, 2)?.bg).toBe("selection");

  list.scroll(1, area.height);
  list.scroll(1, area.height);
  expect(list.selectRow(2)).toBe(true);
  expect(list.selected).toBe(4);
  list.move(1, area.height);
  expect(list.selected).toBe(4);
});
