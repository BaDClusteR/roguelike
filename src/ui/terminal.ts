import type { ColorId } from "./theme";
export type { ColorId, Theme } from "./theme";

export const MIN_COLUMNS = 80;
export const MIN_ROWS = 25;

export interface CellPosition {
  readonly x: number;
  readonly y: number;
}

export interface Terminal {
  readonly cols: number;
  readonly rows: number;
  put(x: number, y: number, ch: string, fg: ColorId, bg?: ColorId, opacity?: number): void;
  clear(): void;
  flush(): void;
  onResize(callback: () => void): () => void;
}
