import type { ColorId } from "./theme";
export type { ColorId, Theme } from "./theme";

export type CrtMode = boolean | "pda";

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
  overlayGlyph(x: number, y: number, ch: string, fg: ColorId, opacity: number): void;
  strike(x: number, y: number, width: number): void;
  tint(area: CellArea, layers: readonly Tint[]): void;
  clear(): void;
  flush(): void;
  onResize(callback: () => void): () => void;
}
