import { expect, it } from "vitest";
import { drawBlastWave } from "./blast-wave";
import { MemoryTerminal } from "./memory-terminal";

const center = { x: 6, y: 3 };
const rings = [0, 1, 2, 3].map((distance) =>
  Array.from({ length: 13 * 7 }, (_, index) => ({
    x: index % 13,
    y: Math.floor(index / 13),
  })).filter(({ x, y }) => Math.round(Math.hypot(x - center.x, y - center.y)) === distance),
);

function paint(progress: number, open = true) {
  const term = new MemoryTerminal(13, 7);
  const area = { x: 0, y: 0, width: 13, height: 7 };
  const sees = { lit: () => open, open: () => open };
  drawBlastWave(term, area, { x: 0, y: 0 }, { center, rings, progress }, sees, 1);
  term.flush();
  return term;
}
const burning = (term: MemoryTerminal, x: number) => /[█▓▒░≈*:]/u.test(term.cellAt(x, 3)?.ch ?? "");

it("runs from the center to the edge and goes out", () => {
  const start = paint(0.05);
  expect(burning(start, 6)).toBe(true);
  expect(burning(start, 9)).toBe(false);
  const later = paint(0.5);
  expect(burning(later, 9)).toBe(true);
  expect(burning(later, 6)).toBe(false);
  const end = paint(1);
  for (let x = 0; x < 13; x += 1) {
    expect(burning(end, x)).toBe(false);
  }
});

it("draws the same fire for the same moment and nothing where the hero cannot see", () => {
  expect(paint(0.4).toText()).toBe(paint(0.4).toText());
  expect(paint(0.4, false).toText().trim()).toBe("");
});
