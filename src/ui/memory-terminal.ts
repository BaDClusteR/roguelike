import type { ColorId, Terminal } from "./terminal";

interface Cell {
  readonly ch: string;
  readonly fg: ColorId;
  readonly bg: ColorId;
  readonly opacity?: number;
}

export class MemoryTerminal implements Terminal {
  private cells: (Cell | undefined)[];
  private shown: (Cell | undefined)[];
  private size: { cols: number; rows: number };
  private readonly resizeCallbacks = new Set<() => void>();

  constructor(cols: number, rows: number) {
    this.size = { cols, rows };
    this.cells = new Array(cols * rows);
    this.shown = new Array(cols * rows);
  }

  get cols(): number {
    return this.size.cols;
  }

  get rows(): number {
    return this.size.rows;
  }

  put(
    x: number,
    y: number,
    ch: string,
    fg: ColorId,
    bg: ColorId = "background",
    opacity = 1,
  ): void {
    if (x >= 0 && x < this.cols && y >= 0 && y < this.rows) {
      this.cells[y * this.cols + x] = opacity === 1 ? { ch, fg, bg } : { ch, fg, bg, opacity };
    }
  }

  clear(): void {
    this.cells.fill(undefined);
  }

  flush(): void {
    this.shown = this.cells.slice();
  }

  resize(cols: number, rows: number): void {
    if (cols === this.cols && rows === this.rows) {
      return;
    }
    this.size = { cols, rows };
    this.cells = new Array(cols * rows);
    this.shown = new Array(cols * rows);
    for (const callback of this.resizeCallbacks) {
      callback();
    }
  }

  onResize(callback: () => void): () => void {
    this.resizeCallbacks.add(callback);
    return () => this.resizeCallbacks.delete(callback);
  }

  cellAt(x: number, y: number): Cell | undefined {
    if (x >= 0 && x < this.cols && y >= 0 && y < this.rows) {
      return this.shown[y * this.cols + x];
    }
  }

  toText(): string {
    return Array.from({ length: this.rows }, (_, y) =>
      Array.from({ length: this.cols }, (_, x) => this.cellAt(x, y)?.ch ?? " ")
        .join("")
        .trimEnd(),
    ).join("\n");
  }

  toColorMap(): string {
    return Array.from({ length: this.rows }, (_, row) => {
      const runs: { role: string; length: number }[] = [];
      for (let x = 0; x < this.cols; x += 1) {
        const cell = this.cellAt(x, row);
        const role = cell ? `${cell.fg}/${cell.bg}` : ".";
        const last = runs.at(-1);
        if (last?.role === role) {
          last.length += 1;
        } else {
          runs.push({ role, length: 1 });
        }
      }
      return runs.map(({ role, length }) => (length === 1 ? role : `${length}*${role}`)).join(" ");
    }).join("\n");
  }
}
