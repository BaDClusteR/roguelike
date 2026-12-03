import { expect, it } from "vitest";
import { MemoryTerminal } from "../memory-terminal";
import { drawScrollbar } from "./scrollbar";

it("shows its proportional thumb and scrolls a line or a page based on the clicked cell", () => {
  const term = new MemoryTerminal(8, 8);
  const origin = { x: 7, y: 1 };
  expect(drawScrollbar(term, origin, 6, 6, 0, "text", "dim", "panel")).toBeUndefined();
  const click = drawScrollbar(term, origin, 6, 18, 6, "text", "dim", "panel")!;
  term.flush();
  expect([1, 2, 3, 4, 5, 6].map((y) => term.cellAt(7, y)?.ch)).toEqual([
    "↑",
    "│",
    "│",
    "█",
    "│",
    "↓",
  ]);
  expect(click({ x: 7, y: 1 })).toBe(-1);
  expect(click({ x: 7, y: 6 })).toBe(1);
  expect(click({ x: 7, y: 2 })).toBe(-6);
  expect(click({ x: 7, y: 5 })).toBe(6);
  expect(click({ x: 7, y: 4 })).toBe(0);
  expect(click({ x: 6, y: 1 })).toBeUndefined();
  expect(click({ x: 4, y: 8 }, { x: 7, y: 4 })).toBe(6);
  expect(click({ x: 9, y: 0 }, { x: 7, y: 4 })).toBe(-6);
  expect(click({ x: 7, y: 6 }, { x: 6, y: 4 })).toBeUndefined();
});
