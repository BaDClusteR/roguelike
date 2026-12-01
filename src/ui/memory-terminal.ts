import type { CellArea, ColorId, Terminal, Tint } from "./terminal";

interface Cell {
  readonly ch: string;
  readonly fg: ColorId;
  readonly bg: ColorId;
  readonly opacity?: number;
  readonly haze?: Tint;
  readonly layers?: readonly Tint[];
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
    haze?: Tint,
  ): void {
    if (x >= 0 && x < this.cols && y >= 0 && y < this.rows) {
      const i = y * this.cols + x;
      const layers = this.cells[i]?.layers;
      this.cells[i] = {
        ch,
        fg,
        bg,
        ...(opacity === 1 ? {} : { opacity }),
        ...(haze ? { haze } : {}),
        ...(layers ? { layers } : {}),
      };
    }
  }

  tint(area: CellArea, layers: readonly Tint[]): void {
    for (let y = area.y; y < area.y + area.height; y += 1) {
      for (let x = area.x; x < area.x + area.width; x += 1) {
        const i = y * this.cols + x;
        const cell = this.cells[i] ?? { ch: " ", fg: "text", bg: "background" };
        this.cells[i] = { ...cell, layers };
      }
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
