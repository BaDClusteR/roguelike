import { grain } from "./grain";
import type { CellArea, ColorId, GlyphFit, Terminal, Tint } from "./terminal";
import type { Rect } from "./widgets/box";
import { contains } from "./widgets/box";

/** The picture changes this often: an old camera does not give more frames. */
export const STATIC_STEP_MS = 80;
const TEAR_SHIFT = 3;
const BAR = { speed: 45, height: 8, rest: 40 };
const UPPER = 3;
const LOWER = 12;

/** Rows of the picture that have slipped sideways in this frame, if any. */
export function tornRows(frame: number, height: number): { from: number; to: number } | undefined {
  if (grain(81, frame, 3) < 0.94) {
    return;
  }
  const from = Math.floor(grain(82, frame, 4) * height);
  return { from, to: from + 1 + Math.floor(grain(83, frame, 5) * 2.4) };
}

/** Passes everything through, but moves some rows sideways and keeps them inside the picture. */
class TornTerminal implements Terminal {
  constructor(
    private readonly term: Terminal,
    private readonly area: Rect,
    private readonly from: number,
    private readonly to: number,
  ) {}

  get cols() {
    return this.term.cols;
  }
  get rows() {
    return this.term.rows;
  }
  get supportsHalfBlocks() {
    return this.term.supportsHalfBlocks;
  }

  private place(x: number, y: number): number | undefined {
    const row = y - this.area.y;
    const column = row >= this.from && row < this.to ? x + TEAR_SHIFT : x;
    return contains(this.area, { x: column, y }) ? column : undefined;
  }

  put(
    x: number,
    y: number,
    ch: string,
    fg: ColorId,
    bg?: ColorId,
    opacity?: number,
    haze?: Tint,
  ): void {
    const at = this.place(x, y);
    if (at !== undefined) {
      this.term.put(at, y, ch, fg, bg, opacity, haze);
    }
  }
  letter(x: number, y: number, ch: string, fg: ColorId): void {
    const at = this.place(x, y);
    if (at !== undefined) {
      this.term.letter(at, y, ch, fg);
    }
  }
  overlayGlyph(
    x: number,
    y: number,
    ch: string,
    fg: ColorId,
    opacity: number,
    fit?: GlyphFit,
  ): void {
    const at = this.place(x, y);
    if (at !== undefined) {
      this.term.overlayGlyph(at, y, ch, fg, opacity, fit);
    }
  }
  strike(x: number, y: number, width: number, pen?: ColorId): void {
    this.term.strike(this.place(x, y) ?? x, y, width, pen);
  }
  slant(x: number, y: number, width: number): void {
    this.term.slant(this.place(x, y) ?? x, y, width);
  }
  tint(area: CellArea, layers: readonly Tint[]): void {
    for (let y = area.y; y < area.y + area.height; y += 1) {
      for (let x = area.x; x < area.x + area.width; x += 1) {
        const at = this.place(x, y);
        if (at !== undefined) {
          this.term.tint({ x: at, y, width: 1, height: 1 }, layers);
        }
      }
    }
  }
  fade(x: number, y: number, amount: number): void {
    const at = this.place(x, y);
    if (at !== undefined) {
      this.term.fade(at, y, amount);
    }
  }
  clear(): void {
    this.term.clear();
  }
  flush(): void {
    this.term.flush();
  }
  capture(): () => void {
    return this.term.capture();
  }
  onResize(callback: () => void): () => void {
    return this.term.onResize(callback);
  }
}

/** What a camera shows: the picture itself, grain over it, a rolling bar and rows that slip. */
export function drawCameraPicture(
  term: Terminal,
  area: Rect,
  clock: number | undefined,
  draw: (term: Terminal) => void,
): void {
  const frame = Math.floor((clock ?? 0) / STATIC_STEP_MS);
  const torn = clock === undefined ? undefined : tornRows(frame, area.height);
  draw(torn ? new TornTerminal(term, area, torn.from, torn.to) : term);
  const roll =
    clock === undefined
      ? undefined
      : Math.floor((frame * STATIC_STEP_MS) / BAR.speed) % (area.height * 2 + BAR.rest);
  const strength = (x: number, row: number): number => {
    const under = roll === undefined ? -1 : roll - row;
    return (
      0.05 +
      Math.floor(grain(84 + frame, x, row) * 5) * 0.022 +
      (under >= 0 && under < BAR.height ? 0.1 : 0)
    );
  };
  for (let y = 0; y < area.height; y += 1) {
    for (let x = 0; x < area.width; x += 1) {
      const layer = (opacity: number, quarters: number): Tint => ({
        color: "techMuted",
        opacity,
        backgroundOnly: true,
        quarters,
      });
      term.tint({ x: area.x + x, y: area.y + y, width: 1, height: 1 }, [
        layer(strength(x, 2 * y), UPPER),
        layer(strength(x, 2 * y + 1), LOWER),
      ]);
    }
  }
}
