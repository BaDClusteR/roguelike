export interface GridLayout {
  readonly width: number;
  readonly height: number;
  readonly cols: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly left: number;
  readonly top: number;
}

export function calculateGrid(
  width: number,
  height: number,
  dpr: number,
  cellWidth: number,
  cellHeight: number,
  minimum = { minCols: 0, minRows: 0 },
): GridLayout {
  const pixelCellWidth = Math.max(1, Math.round(cellWidth * dpr));
  const pixelCellHeight = Math.max(1, Math.round(cellHeight * dpr));
  const pixelWidth = Math.max(minimum.minCols * pixelCellWidth, Math.round(width * dpr));
  const pixelHeight = Math.max(minimum.minRows * pixelCellHeight, Math.round(height * dpr));
  const cols = Math.floor(pixelWidth / pixelCellWidth);
  const rows = Math.floor(pixelHeight / pixelCellHeight);

  return {
    width: pixelWidth,
    height: pixelHeight,
    cols,
    rows,
    cellWidth: pixelCellWidth,
    cellHeight: pixelCellHeight,
    left: Math.floor((pixelWidth - cols * pixelCellWidth) / 2),
    top: Math.floor((pixelHeight - rows * pixelCellHeight) / 2),
  };
}

export function gridCellAt(layout: GridLayout, pixelX: number, pixelY: number) {
  const x = Math.floor((pixelX - layout.left) / layout.cellWidth);
  const y = Math.floor((pixelY - layout.top) / layout.cellHeight);
  if (x >= 0 && x < layout.cols && y >= 0 && y < layout.rows) {
    return { x, y };
  }
}
