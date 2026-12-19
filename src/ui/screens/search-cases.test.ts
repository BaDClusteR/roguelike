import { expect, it } from "vitest";
import { MemoryTerminal } from "../memory-terminal";
import type { CaseKind } from "./search-cases";
import { drawSearchCase } from "./search-cases";

const kinds: readonly CaseKind[] = [
  "locker",
  "safe",
  "crate",
  "pack",
  "matePack",
  "counter",
  "cloth",
  "floor",
];

it.each(kinds)("leaves an even dark place for the list in a %s of any width", (kind) => {
  for (const width of [38, 60]) {
    const term = new MemoryTerminal(width + 2, 20);
    const area = { x: 1, y: 1, width, height: 16 };
    const inside = drawSearchCase(term, area, { kind, seed: 5 }, "СОДЕРЖИМОЕ", true);
    term.flush();
    expect(inside.height).toBe(13);
    // An open door takes some of a wide case, the list is never narrower than in a small one.
    expect(inside.width).toBeGreaterThanOrEqual(34);
    expect(inside.x + inside.width).toBeLessThanOrEqual(area.x + width);
    expect(term.toText().split("\n")[area.y + 1]).toContain("СОДЕРЖИМОЕ");
    for (let y = inside.y; y < inside.y + inside.height; y += 1) {
      for (const x of [inside.x, inside.x + inside.width - 1]) {
        expect(term.cellAt(x, y)?.ch).toBe(" ");
      }
    }
    expect(term.cellAt(0, 5)?.layers ?? []).toHaveLength(0);
  }
});
