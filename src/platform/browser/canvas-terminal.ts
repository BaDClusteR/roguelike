import type {
  CellArea,
  ColorId,
  CrtMode,
  PointerCell,
  Terminal,
  Theme,
  Tint,
} from "../../ui/terminal";
import { CrtDisplay, crtSourcePoint } from "./crt-display";
import { boxRectangles } from "./box-drawing";
import { calculateGrid, gridCellAt } from "./grid-layout";
import type { GridLayout } from "./grid-layout";

const fontFace = '"JetBrains Mono", "Cascadia Mono", Menlo, Consolas, monospace';

interface Cell {
  readonly ch: string;
  readonly fg: ColorId;
  readonly bg: ColorId;
  readonly opacity?: number;
  readonly haze?: Tint;
  readonly struck?: true;
  readonly layers?: readonly Tint[];
  readonly overlay?: { ch: string; fg: ColorId; opacity: number };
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
          layer.backgroundOnly === b[i]?.backgroundOnly,
      ))
  );
}

interface CanvasOptions {
  readonly theme: Theme;
  readonly minCols: number;
  readonly minRows: number;
  readonly minFontSize: number;
  readonly smallWindowMessage: string;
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
    this.preferredFontSize = options.minFontSize;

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

  strike(x: number, y: number, width: number): void {
    for (let column = Math.max(0, x); column < Math.min(this.cols, x + width); column += 1) {
      const index = y * this.cols + column;
      const cell = this.current[index];
      if (cell) {
        this.current[index] = { ...cell, struck: true };
      }
    }
  }

  overlayGlyph(x: number, y: number, ch: string, fg: ColorId, opacity: number): void {
    if (x >= 0 && x < this.cols && y >= 0 && y < this.rows) {
      const index = y * this.cols + x;
      const base = this.current[index] ?? { ch: " ", fg: "text", bg: "background" };
      this.current[index] = { ...base, overlay: { ch, fg, opacity } };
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

  clear(): void {
    this.current.fill(undefined);
  }

  flush(): void {
    const { canvas, context, layout } = this;
    let changed = this.bitmapDirty || this.paletteDirty;
    if (changed) {
      if (this.bitmapDirty) {
        canvas.width = Math.round(this.width * this.dpr);
        canvas.height = Math.round(this.height * this.dpr);
        context.textAlign = "center";
        context.font = this.font;
      }
      this.bitmapDirty = false;
      this.paletteDirty = false;
      context.fillStyle = this.theme.background;
      context.fillRect(0, 0, canvas.width, canvas.height);
      this.shown.fill(undefined);
      if (!layout) {
        this.drawSmallWindow();
      }
    }
    if (!layout) {
      this.crt.present(undefined, changed);
      return;
    }

    for (let i = 0; i < this.current.length; i += 1) {
      const next = this.current[i];
      const previous = this.shown[i];
      if (
        next?.ch === previous?.ch &&
        next?.struck === previous?.struck &&
        next?.fg === previous?.fg &&
        next?.bg === previous?.bg &&
        next?.opacity === previous?.opacity &&
        next?.overlay?.ch === previous?.overlay?.ch &&
        next?.overlay?.fg === previous?.overlay?.fg &&
        next?.overlay?.opacity === previous?.overlay?.opacity &&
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
    this.layout = undefined;

    for (let size = this.preferredFontSize; size >= this.options.minFontSize; size -= 1) {
      const font = `${size * dpr}px ${fontFace}`;
      this.context.font = font;
      const metrics = this.context.measureText("М");
      const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent;
      const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent;
      const layout = calculateGrid(
        width,
        height,
        dpr,
        metrics.width / dpr,
        (ascent + descent) / dpr,
      );
      if (layout.cols < this.options.minCols || layout.rows < this.options.minRows) {
        continue;
      }

      this.layout = layout;
      this.font = font;
      this.baseline = Math.round((layout.cellHeight + ascent - descent) / 2);
      break;
    }

    this.current = new Array(this.cols * this.rows);
    this.shown = new Array(this.current.length);
    this.bitmapDirty = true;
    for (const callback of this.resizeCallbacks) {
      callback();
    }
  }

  private drawSmallWindow(): void {
    const { canvas, context, dpr } = this;
    context.fillStyle = this.theme.text;
    context.font = `${14 * dpr}px ${fontFace}`;
    context.textBaseline = "middle";
    context.fillText(
      this.options.smallWindowMessage,
      canvas.width / 2,
      canvas.height / 2,
      Math.max(1, canvas.width - 8 * dpr),
    );
  }

  private drawCell(x: number, y: number, width: number, height: number, cell?: Cell): void {
    const { context } = this;
    context.fillStyle = this.theme[cell?.bg ?? "background"];
    context.fillRect(x, y, width, height);
    const paintTint = ({ color, opacity }: Tint): void => {
      context.fillStyle = this.theme[color];
      context.globalAlpha = opacity;
      context.fillRect(x, y, width, height);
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
    this.drawGlyph(x, y, width, height, cell);
    this.drawGlyph(x, y, width, height, cell?.overlay);
    if (cell?.struck) {
      context.fillStyle = this.theme[cell.fg];
      context.fillRect(x, y + Math.floor(height / 2), width, Math.max(1, Math.round(this.dpr)));
    }
    for (const layer of cell?.layers ?? []) {
      if (!layer.backgroundOnly) {
        paintTint(layer);
      }
    }
  }

  private drawGlyph(
    x: number,
    y: number,
    width: number,
    height: number,
    cell?: Pick<Cell, "ch" | "fg" | "opacity">,
  ): void {
    if (!cell || cell.ch === " ") {
      return;
    }

    const { context } = this;
    context.fillStyle = this.theme[cell.fg];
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
    context.fillText(cell.ch, x + width / 2, y + this.baseline);
    context.restore();
    context.globalAlpha = 1;
  }
}
