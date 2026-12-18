import { grain } from "./grain";
import type { Terminal } from "./terminal";
import type { Rect } from "./widgets/box";

/** A number for the grain of one sheet: the same sheet always looks the same. */
export function paperSeed(id: string): number {
  let hash = 2166136261;
  for (const ch of id) {
    hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  }
  return hash >>> 0;
}

/**
 * A sheet that lay for years on a table underground: yellowed at the edges, uneven, with a fold,
 * a stain or two and a torn lower edge. Everything is a background, so words go on top.
 */
export function drawOldPaper(term: Terminal, { x, y, width, height }: Rect, seed: number): void {
  const stains = Array.from({ length: 1 + Math.floor(grain(seed, 1, 1) * 2) }, (_, index) => ({
    x: 2 + Math.floor(grain(seed, 2, index) * Math.max(1, width - 4)),
    y: 1 + Math.floor(grain(seed, 3, index) * Math.max(1, height - 3)),
    radius: 2 + grain(seed, 4, index) * 2.5,
  }));
  const fold = Math.floor(height * (0.45 + grain(seed, 5, 0) * 0.15));
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      term.put(x + col, y + row, " ", "noteInk", "notePaper");
      const edge = Math.min(col, width - 1 - col, (row * 2.2) | 0, ((height - 1 - row) * 2.2) | 0);
      const near = Math.max(0, 1 - edge / 4);
      const aged =
        0.05 * grain(seed, col, row) + 0.4 * near * near * (0.8 + 0.2 * grain(seed + 1, col, row));
      // Wide blotches of yellow, not a flat colour.
      const blotch =
        grain(seed + 2, col >> 2, row >> 1) * 0.5 + grain(seed + 3, col >> 3, row >> 2) * 0.5;
      const ring = stains.reduce((most, stain) => {
        const distance = Math.hypot((col - stain.x) / 2, row - stain.y);
        const rim = Math.abs(distance - stain.radius);
        return Math.max(
          most,
          rim < 0.5 ? 0.16 : distance < stain.radius ? 0.04 + 0.02 * grain(seed + 4, col, row) : 0,
        );
      }, 0);
      const torn = row === height - 1 && grain(seed + 6, col, 1) > 0.5;
      term.tint({ x: x + col, y: y + row, width: 1, height: 1 }, [
        { color: "noteAged", opacity: Math.min(0.75, aged + 0.08 * blotch), backgroundOnly: true },
        ...(ring
          ? [{ color: "noteStain" as const, opacity: ring, backgroundOnly: true as const }]
          : []),
        ...(row === fold
          ? [
              {
                color: "noteAged" as const,
                opacity: 0.55,
                backgroundOnly: true as const,
                band: [0.42, 0.52] as const,
              },
            ]
          : []),
        ...(torn
          ? [
              {
                color: "background" as const,
                opacity: 1,
                backgroundOnly: true as const,
                // The two lower quarters: the edge is torn off there.
                quarters: 12,
              },
            ]
          : []),
      ]);
    }
  }
}
