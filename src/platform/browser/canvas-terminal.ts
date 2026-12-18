import type {
  CellArea,
  ColorId,
  CrtMode,
  GlyphFit,
  PointerCell,
  Terminal,
  Theme,
  Tint,
} from "../../ui/terminal";
import { CrtDisplay, crtSourcePoint } from "./crt-display";
import { boxRectangles, quarterRectangles } from "./box-drawing";
import { calculateGrid, gridCellAt } from "./grid-layout";
import type { GridLayout } from "./grid-layout";

const SLANT = -0.2;
const fontFace = '"JetBrains Mono", "Cascadia Mono", Menlo, Consolas, monospace';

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

function sameLayers(a: readonly Tint[] | undefined, b: readonly Tint[] | undefined): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.length === b.length &&
      a.every(
        (layer, i) =>
          layer.color === b[i]?.color &&
          layer.opacity === b[i]?.opacity &&
          layer.backgroundOnly === b[i]?.backgroundOnly &&
          layer.quarters === b[i]?.quarters &&
          layer.band?.[0] === b[i]?.band?.[0] &&
          layer.band?.[1] === b[i]?.band?.[1],
      ))
  );
}

function sameFit(a: GlyphFit | undefined, b: GlyphFit | undefined): boolean {
  return a === b || (a?.scale === b?.scale && a?.dx === b?.dx && a?.dy === b?.dy);
}

interface CanvasOptions {
  readonly theme: Theme;
  readonly minCols: number;
  readonly minRows: number;
  readonly initialFontSize: number;
  readonly fadedColor: (theme: Theme, role: ColorId, amount: number) => string;
}

export class CanvasTerminal implements Terminal {
  readonly supportsHalfBlocks = true;
  private readonly context: CanvasRenderingContext2D;
  private readonly crt: CrtDisplay;
  private readonly resizeCallbacks = new Set<() => void>();
  private layout: GridLayout | undefined;
  private current: (Cell | undefined)[] = [];
  private shown: (Cell | undefined)[] = [];
  private preferredFontSize: number;
  private font = "";
  private baseline = 0;
  private width = -1;
  private height = -1;
  private dpr = 1;
  private bitmapDirty = true;
  private paletteDirty = false;
  private theme: Theme;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly options: CanvasOptions,
  ) {
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) {
      throw new Error("Canvas 2D context is unavailable.");
    }
    this.context = context;
    this.crt = new CrtDisplay(canvas);
    this.theme = options.theme;
    this.preferredFontSize = options.initialFontSize;

    new ResizeObserver(() => this.resize()).observe(canvas);
    this.watchPixelRatio();
  }

  get cols(): number {
    return this.layout?.cols ?? 0;
  }

  get rows(): number {
    return this.layout?.rows ?? 0;
  }

  setCrt(enabled: CrtMode): void {
    this.crt.setEnabled(enabled);
  }

  setFontSize(size: number): void {
    this.preferredFontSize = size;
    this.resize(true);
  }

  setTheme(theme: Theme): void {
    if (theme !== this.theme) {
      this.theme = theme;
      this.paletteDirty = true;
    }
  }

  onResize(callback: () => void): () => void {
    this.resizeCallbacks.add(callback);
    return () => this.resizeCallbacks.delete(callback);
  }

  cellAt(clientX: number, clientY: number): PointerCell | undefined {
    const layout = this.layout;
    if (!layout) {
      return;
    }

    const bounds = this.canvas.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) {
      return;
    }
    const x = ((clientX - bounds.left) * layout.width) / bounds.width;
    const y = ((clientY - bounds.top) * layout.height) / bounds.height;
    const source = this.crt.curved ? crtSourcePoint(layout.width, layout.height, x, y) : { x, y };
    const cell = gridCellAt(layout, source.x, source.y);
    if (!cell) {
      return;
    }
    const top = layout.top + cell.y * layout.cellHeight;
    return source.y - top >= Math.ceil(layout.cellHeight / 2) ? { ...cell, lowerHalf: true } : cell;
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
      this.current[i] = { ch, fg, bg, opacity, haze };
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
      const cell = this.current[index];
      if (cell) {
        this.current[index] = { ...cell, ...change };
      }
    }
  }

  letter(x: number, y: number, ch: string, fg: ColorId): void {
    if (x >= 0 && x < this.cols && y >= 0 && y < this.rows) {
      const index = y * this.cols + x;
      const base = this.current[index] ?? { ch: " ", fg: "text", bg: "background" };
      this.current[index] = { ...base, ch, fg };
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
      const base = this.current[index] ?? { ch: " ", fg: "text", bg: "background" };
      this.current[index] = { ...base, overlay: { ch, fg, opacity, ...(fit && { fit }) } };
    }
  }

  tint(area: CellArea, layers: readonly Tint[]): void {
    for (let y = area.y; y < area.y + area.height; y += 1) {
      for (let x = area.x; x < area.x + area.width; x += 1) {
        const i = y * this.cols + x;
        const cell = this.current[i] ?? { ch: " ", fg: "text", bg: "background" };
        this.current[i] = { ...cell, layers: [...(cell.layers ?? []), ...layers] };
      }
    }
  }

  fade(x: number, y: number, amount: number): void {
    const index = y * this.cols + x;
    const cell = this.current[index];
    if (cell && x >= 0 && x < this.cols) {
      this.current[index] = { ...cell, faded: amount };
    }
  }

  clear(): void {
    this.current.fill(undefined);
  }

  flush(): void {
    const { canvas, context, layout } = this;
    if (!layout) {
      return;
    }
    let changed = this.bitmapDirty || this.paletteDirty;
    if (changed) {
      if (this.bitmapDirty) {
        canvas.width = layout.width;
        canvas.height = layout.height;
        context.textAlign = "center";
        context.font = this.font;
      }
      this.bitmapDirty = false;
      this.paletteDirty = false;
      context.fillStyle = this.theme.background;
      context.fillRect(0, 0, canvas.width, canvas.height);
      this.shown.fill(undefined);
    }

    for (let i = 0; i < this.current.length; i += 1) {
      const next = this.current[i];
      const previous = this.shown[i];
      if (
        next?.ch === previous?.ch &&
        next?.struck === previous?.struck &&
        next?.slanted === previous?.slanted &&
        next?.faded === previous?.faded &&
        next?.fg === previous?.fg &&
        next?.bg === previous?.bg &&
        next?.opacity === previous?.opacity &&
        next?.overlay?.ch === previous?.overlay?.ch &&
        next?.overlay?.fg === previous?.overlay?.fg &&
        next?.overlay?.opacity === previous?.overlay?.opacity &&
        sameFit(next?.overlay?.fit, previous?.overlay?.fit) &&
        next?.haze?.color === previous?.haze?.color &&
        next?.haze?.opacity === previous?.haze?.opacity &&
        sameLayers(next?.layers, previous?.layers)
      ) {
        continue;
      }

      const x = layout.left + (i % layout.cols) * layout.cellWidth;
      const y = layout.top + Math.floor(i / layout.cols) * layout.cellHeight;
      this.drawCell(x, y, layout.cellWidth, layout.cellHeight, next);
      this.shown[i] = next;
      changed = true;
    }
    this.crt.present(layout, changed);
  }

  private watchPixelRatio(): void {
    const media = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    media.addEventListener(
      "change",
      () => {
        this.watchPixelRatio();
        this.resize();
      },
      { once: true },
    );
  }

  private resize(remeasure = false): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio;
    if (!remeasure && width === this.width && height === this.height && dpr === this.dpr) {
      return;
    }

    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.font = `${this.preferredFontSize * dpr}px ${fontFace}`;
    this.context.font = this.font;
    const metrics = this.context.measureText("М");
    const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent;
    const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent;
    const layout = calculateGrid(
      width,
      height,
      dpr,
      metrics.width / dpr,
      (ascent + descent) / dpr,
      this.options,
    );
    this.layout = layout;
    this.canvas.style.minWidth = `${(layout.cellWidth * this.options.minCols) / dpr}px`;
    this.canvas.style.minHeight = `${(layout.cellHeight * this.options.minRows) / dpr}px`;
    this.baseline = Math.round((layout.cellHeight + ascent - descent) / 2);

    this.current = new Array(this.cols * this.rows);
    this.shown = new Array(this.current.length);
    this.bitmapDirty = true;
    for (const callback of this.resizeCallbacks) {
      callback();
    }
  }

  private drawCell(x: number, y: number, width: number, height: number, cell?: Cell): void {
    const { context } = this;
    const faded = cell?.faded ?? 0;
    context.fillStyle = this.color(cell?.bg ?? "background", faded);
    context.fillRect(x, y, width, height);
    const paintTint = ({ color, opacity, quarters, band }: Tint): void => {
      context.fillStyle = this.color(color, faded);
      context.globalAlpha = opacity;
      if (band) {
        const top = Math.round(height * band[0]);
        context.fillRect(x, y + top, width, Math.max(1, Math.round(height * band[1]) - top));
      } else if (quarters === undefined) {
        context.fillRect(x, y, width, height);
      } else {
        for (const rect of quarterRectangles(quarters, width, height)) {
          context.fillRect(x + rect.x, y + rect.y, rect.width, rect.height);
        }
      }
      context.globalAlpha = 1;
    };
    if (cell?.haze) {
      paintTint(cell.haze);
    }
    for (const layer of cell?.layers ?? []) {
      if (layer.backgroundOnly) {
        paintTint(layer);
      }
    }
    this.drawGlyph(x, y, width, height, faded, cell);
    this.drawGlyph(x, y, width, height, faded, cell?.overlay);
    if (cell?.struck) {
      const pen = cell.struck === true ? undefined : cell.struck;
      context.fillStyle = this.color(pen ?? cell.fg, faded);
      const thickness = pen
        ? Math.max(2, Math.round(width / 5))
        : Math.max(1, Math.round(this.dpr));
      // A hand does not draw straight lines.
      const tremor = pen ? Math.round((((x * 7 + y * 13) % 5) - 2) * height * 0.02) : 0;
      context.fillRect(x, y + Math.floor(height / 2) + tremor, width, thickness);
    }
    for (const layer of cell?.layers ?? []) {
      if (!layer.backgroundOnly) {
        paintTint(layer);
      }
    }
  }

  private color(role: ColorId, faded: number): string {
    return faded > 0 ? this.options.fadedColor(this.theme, role, faded) : this.theme[role];
  }

  private drawGlyph(
    x: number,
    y: number,
    width: number,
    height: number,
    faded: number,
    cell?: Pick<Cell, "ch" | "fg" | "opacity" | "slanted"> & { readonly fit?: GlyphFit },
  ): void {
    if (!cell || cell.ch === " ") {
      return;
    }

    const { context } = this;
    context.fillStyle = this.color(cell.fg, faded);
    context.globalAlpha = cell.opacity ?? 1;
    const rectangles = boxRectangles(cell.ch, width, height, this.dpr);
    if (rectangles) {
      for (const rect of rectangles) {
        context.fillRect(x + rect.x, y + rect.y, rect.width, rect.height);
      }
      context.globalAlpha = 1;
      return;
    }

    context.save();
    context.beginPath();
    context.rect(x, y, width, height);
    context.clip();
    if (cell.fit) {
      // Scaled around the middle of the cell, then moved.
      const { scale, dx, dy } = cell.fit;
      context.translate(x + width * (0.5 + dx), y + height * (0.5 + dy));
      context.scale(scale, scale);
      context.fillText(cell.ch, 0, this.baseline - height / 2);
    } else if (cell.slanted) {
      context.translate(x + width / 2, y + this.baseline);
      context.transform(1, 0, SLANT, 1, -SLANT * height * 0.28, 0);
      context.fillText(cell.ch, 0, 0);
    } else {
      context.fillText(cell.ch, x + width / 2, y + this.baseline);
    }
    context.restore();
    context.globalAlpha = 1;
  }
}
