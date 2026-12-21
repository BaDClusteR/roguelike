import type { ColorId } from "./theme";
export type { ColorId, Theme } from "./theme";

// Damage to the glass of a device, in cells from the top left corner of its display.
// Cells are fractional: the lines are drawn over the picture, not with glyphs.
export interface GlassCrack {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly opacity: number;
  readonly wide?: true;
}

export interface GlassDamage {
  readonly cracks: readonly GlassCrack[];
  readonly chips: readonly (readonly CellPosition[])[];
}

export type CrtMode = boolean | { readonly pda: CellArea; readonly damage?: GlassDamage };

export const MIN_COLUMNS = 80;
export const MIN_ROWS = 25;

export interface CellPosition {
  readonly x: number;
  readonly y: number;
}

export interface PointerCell extends CellPosition {
  readonly lowerHalf?: true;
}

export interface Tint {
  readonly color: ColorId;
  readonly opacity: number;
  readonly backgroundOnly?: true;
  /** Bits of the painted quarters, clockwise from the top left one; all of them when absent. */
  readonly quarters?: number;
  /** A strip across the cell instead: parts of its height counted from the top. */
  readonly band?: readonly [from: number, to: number];
}

/** A glyph smaller than the cell, moved from its middle by parts of the cell. */
export interface GlyphFit {
  readonly scale: number;
  readonly dx: number;
  readonly dy: number;
}

export interface CellArea extends CellPosition {
  readonly width: number;
  readonly height: number;
}

export interface Terminal {
  readonly cols: number;
  readonly rows: number;
  readonly supportsHalfBlocks?: boolean;
  put(
    x: number,
    y: number,
    ch: string,
    fg: ColorId,
    bg?: ColorId,
    opacity?: number,
    haze?: Tint,
  ): void;
  /** A character over what is already in the cell: its background and tints stay. */
  letter(x: number, y: number, ch: string, fg: ColorId): void;
  overlayGlyph(
    x: number,
    y: number,
    ch: string,
    fg: ColorId,
    opacity: number,
    fit?: GlyphFit,
  ): void;
  // With a pen it is a line drawn by hand over the words, otherwise a thin one in their color.
  strike(x: number, y: number, width: number, pen?: ColorId): void;
  // Leans drawn characters like handwriting.
  slant(x: number, y: number, width: number): void;
  tint(area: CellArea, layers: readonly Tint[]): void;
  // Takes the color out of a drawn cell: 0 leaves it as it is, 1 leaves a dark gray.
  fade(x: number, y: number, amount: number): void;
  clear(): void;
  flush(): void;
  /** Keeps the picture that is on the screen now. The returned function puts it back as drawn. */
  capture(): () => void;
  onResize(callback: () => void): () => void;
}
