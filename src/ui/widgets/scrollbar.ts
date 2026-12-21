import type { CellPosition, ColorId, Terminal } from "../terminal";

export function drawScrollbar(
  term: Terminal,
  { x, y }: CellPosition,
  height: number,
  count: number,
  offset: number,
  foreground: ColorId,
  track: ColorId,
  /** Without it the bar is written over whatever is there. */
  background?: ColorId,
): ((point: CellPosition, dragFrom?: CellPosition) => number | undefined) | undefined {
  if (height < 3 || count <= height) {
    return;
  }
  const trackLength = height - 2;
  const thumbLength = Math.max(1, Math.floor((trackLength * height) / count));
  const start = Math.round(((trackLength - thumbLength) * offset) / (count - height));
  const mark = (row: number, ch: string, tone: ColorId) =>
    background === undefined
      ? term.letter(x, y + row, ch, tone)
      : term.put(x, y + row, ch, tone, background);
  mark(0, "↑", offset > 0 ? foreground : track);
  mark(height - 1, "↓", offset < count - height ? foreground : track);
  for (let i = 0; i < trackLength; i += 1) {
    const thumb = i >= start && i < start + thumbLength;
    mark(1 + i, thumb ? "█" : "│", thumb ? foreground : track);
  }
  return (point, dragFrom) => {
    const row = point.y - y;
    if (dragFrom) {
      const grabbed = dragFrom.y - y;
      if (dragFrom.x !== x || grabbed <= 0 || grabbed >= height - 1) {
        return;
      }
      const travel = trackLength - thumbLength;
      const progress =
        travel > 0 ? (row - 1 - Math.floor(thumbLength / 2)) / travel : (row - 1) / trackLength;
      return Math.round(Math.min(1, Math.max(0, progress)) * (count - height)) - offset;
    }
    if (point.x !== x || row < 0 || row >= height) {
      return;
    }
    if (row === 0 || row === height - 1) {
      return row === 0 ? -1 : 1;
    }
    return row <= start ? -height : row > start + thumbLength ? height : 0;
  };
}
