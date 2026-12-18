import { expect, it } from "vitest";
import { MemoryTerminal } from "./memory-terminal";
import { drawSleep, drawStartled, sleeperOpacity } from "./sleepers";

const cell = { x: 1, y: 1 };

function sleeping(covered: boolean, at?: number) {
  const term = new MemoryTerminal(3, 3);
  term.put(cell.x, cell.y, "s", "neutral");
  drawSleep(term, cell, covered, at);
  term.flush();
  return term.cellAt(cell.x, cell.y)!;
}

it("leaves the letter in place and hangs a small z over it", () => {
  const still = sleeping(false);
  expect(still).toMatchObject({ ch: "s", overlay: { ch: "z" } });
  expect(still.layers).toBeUndefined();
  expect(still.overlay!.fit!.scale).toBeLessThan(0.6);
  expect(sleeperOpacity(cell, false)).toBeLessThan(sleeperOpacity(cell, true));
  expect(sleeperOpacity(cell, true)).toBeLessThan(1);
});

it("raises the z, melts it and starts again", () => {
  const heights = Array.from({ length: 26 }, (_, step) => {
    const { opacity, fit } = sleeping(false, step * 100).overlay!;
    expect(opacity).toBeGreaterThanOrEqual(0);
    expect(opacity).toBeLessThanOrEqual(1);
    return fit!.dy;
  });
  expect(heights.filter((dy, index) => index > 0 && dy > heights[index - 1]!)).toHaveLength(1);
});

it("covers the lower part of the letter with a blanket", () => {
  const layers = sleeping(true).layers!;
  expect(layers.map(({ color }) => color)).toEqual(["blanket", "blanketEdge"]);
  expect(layers[0]!.band![0]).toBeGreaterThan(0.4);
});

it("puts an exclamation mark beside someone who has just woken", () => {
  const term = new MemoryTerminal(3, 3);
  term.put(cell.x, cell.y, "s", "neutral");
  drawStartled(term, cell);
  term.flush();
  expect(term.cellAt(cell.x, cell.y)).toMatchObject({ ch: "s", overlay: { ch: "!", fg: "warn" } });
});
