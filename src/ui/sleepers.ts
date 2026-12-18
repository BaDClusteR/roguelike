import type { CellPosition, Terminal } from "./terminal";

const BREATH_MS = 1100;
const RISE_MS = 2600;

/** The time of still pictures: the small letter hangs where it is seen best. */
const still = { breath: 0.5, rise: 0.35, opacity: 0.9 };

function breathing({ x, y }: CellPosition, at: number | undefined): number {
  return at === undefined ? still.breath : 0.5 + 0.5 * Math.sin(at / BREATH_MS + x * 1.7 + y);
}

/** A sleeper keeps the letter by which it is known, only quieter. */
export function sleeperOpacity(cell: CellPosition, covered: boolean, at?: number): number {
  return covered ? 0.66 : 0.44 + 0.2 * breathing(cell, at);
}

/**
 * Over the letter: a small "z" rises in the corner of the cell and melts, and a blanket covers those
 * who have one to the chest. The time is in milliseconds; without it the picture stands still.
 */
export function drawSleep(
  term: Terminal,
  cell: CellPosition,
  covered: boolean,
  at?: number,
  opacity = 1,
): void {
  const { x, y } = cell;
  const rise = at === undefined ? still.rise : (at / RISE_MS + x * 0.31 + y * 0.17) % 1;
  if (covered) {
    const top = 0.56 - 0.05 * breathing(cell, at);
    term.tint({ x, y, width: 1, height: 1 }, [
      { color: "blanket", opacity, band: [top, 0.94] },
      { color: "blanketEdge", opacity, band: [top, top + 0.07] },
    ]);
  }
  const melt = at === undefined ? still.opacity : Math.sin(Math.PI * rise);
  term.overlayGlyph(x, y, "z", "text", opacity * melt, {
    scale: 0.46 + 0.12 * rise,
    dx: 0.32,
    dy: -(0.16 + 0.2 * rise),
  });
}

/** Something has woken it just now. */
export function drawStartled(term: Terminal, { x, y }: CellPosition, opacity = 1): void {
  term.overlayGlyph(x, y, "!", "warn", opacity, { scale: 0.72, dx: 0.38, dy: -0.26 });
}
