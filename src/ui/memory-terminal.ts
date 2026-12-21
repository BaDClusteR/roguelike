import type { CellArea, ColorId, GlyphFit, Terminal, Tint } from "./terminal";

interface Cell {
  readonly ch: string;
  readonly fg: ColorId;
  readonly bg: ColorId;
  readonly opacity?: number;
  readonly haze?: Tint;
  readonly struck?: true | ColorId;
  readonly slanted?: true;
  readonly layers?: readonly Tint[];
  readonly overlay?: { ch: string; fg: ColorId; opacity: number; fit?: GlyphFit };
  readonly faded?: number;
}

export class MemoryTerminal implements Terminal {
  private cells: (Cell | undefined)[];
  private shown: (Cell | undefined)[];
  private size: { cols: number; rows: number };
  private readonly resizeCallbacks = new Set<() => void>();

  constructor(
    cols: number,
    rows: number,
    readonly supportsHalfBlocks = true,
  ) {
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
      this.cells[i] = {
        ch,
        fg,
        bg,
        ...(opacity === 1 ? {} : { opacity }),
        ...(haze ? { haze } : {}),
      };
    }
  }

  strike(x: number, y: number, width: number, pen?: ColorId): void {
    this.mark(x, y, width, { struck: pen ?? true });
  }

  slant(x: number, y: number, width: number): void {
    this.mark(x, y, width, { slanted: true });
  }

  private mark(
    x: number,
    y: number,
    width: number,
    change: Partial<Pick<Cell, "struck" | "slanted">>,
  ): void {
    for (let column = Math.max(0, x); column < Math.min(this.cols, x + width); column += 1) {
      const index = y * this.cols + column;
      const cell = this.cells[index];
      if (cell) {
        this.cells[index] = { ...cell, ...change };
      }
    }
  }

  letter(x: number, y: number, ch: string, fg: ColorId): void {
    if (x >= 0 && x < this.cols && y >= 0 && y < this.rows) {
      const index = y * this.cols + x;
      const base = this.cells[index] ?? { ch: " ", fg: "text", bg: "background" };
      this.cells[index] = { ...base, ch, fg };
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
    if (x >= 0 && x < this.cols && y >= 0 && y < this.rows) {
      const index = y * this.cols + x;
      const base = this.cells[index] ?? { ch: " ", fg: "text", bg: "background" };
      this.cells[index] = { ...base, overlay: { ch, fg, opacity, ...(fit && { fit }) } };
    }
  }

  tint(area: CellArea, layers: readonly Tint[]): void {
    for (let y = area.y; y < area.y + area.height; y += 1) {
      for (let x = area.x; x < area.x + area.width; x += 1) {
        const i = y * this.cols + x;
        const cell = this.cells[i] ?? { ch: " ", fg: "text", bg: "background" };
        this.cells[i] = { ...cell, layers: [...(cell.layers ?? []), ...layers] };
      }
    }
  }

  fade(x: number, y: number, amount: number): void {
    const index = y * this.cols + x;
    const cell = this.cells[index];
    if (cell && x >= 0 && x < this.cols) {
      this.cells[index] = { ...cell, faded: amount };
    }
  }

  clear(): void {
    this.cells.fill(undefined);
  }

  capture(): () => void {
    const picture = this.shown.slice();
    const { cols } = this;
    return () => {
      // After a change of size the old picture does not fit any more.
      if (cols === this.cols && picture.length === this.cells.length) {
        this.cells = picture.slice();
      }
    };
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
