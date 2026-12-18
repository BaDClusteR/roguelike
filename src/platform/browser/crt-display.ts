import type { CrtMode, GlassDamage } from "../../ui/terminal";
import type { GridLayout } from "./grid-layout";

const CRT_CURVATURE = 0.005;
const CRT_SWEEP_DURATION_MS = 1_050;
const CRT_SWEEP_PERIOD_MS = 21_200;

const SWEEP_RADIUS = 1.1;

function stripSize(length: number): number {
  return Math.max(3, Math.ceil(length / 256));
}

export function glassInset(length: number, across: number, coordinate: number): number {
  const strip = stripSize(across);
  const start = Math.floor(coordinate / strip) * strip;
  const middle = start + Math.min(strip, across - start) / 2;
  const edge = (2 * middle) / across - 1;
  return Math.round(length * (0.002 + CRT_CURVATURE * edge * edge));
}

function unbend(pixel: number, length: number, inset: number): number {
  return ((pixel - inset) * length) / (length - 2 * inset);
}

export function crtSourcePoint(width: number, height: number, x: number, y: number) {
  const sourceY = unbend(y, height, glassInset(height, width, x));
  return {
    x: unbend(x, width, glassInset(width, height, Math.max(0, Math.min(height - 1, sourceY)))),
    y: sourceY,
  };
}

export function interferenceOpacity(row: number, center: number, radius: number): number {
  const proximity = Math.max(0, 1 - Math.abs(row + 0.5 - center) / radius);
  return 0.16 * proximity * proximity * (3 - 2 * proximity);
}

export class CrtDisplay {
  private readonly contrast = window.matchMedia("(prefers-contrast: no-preference)");
  private readonly motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
  private readonly glass = document.createElement("div");
  private readonly image = document.createElement("canvas").getContext("2d", { alpha: false });
  private readonly horizontal = document.createElement("canvas").getContext("2d");
  private readonly interference = document.createElement("canvas").getContext("2d");
  private readonly cracks = document.createElement("canvas").getContext("2d");
  private damage: GlassDamage | undefined;
  private layout: GridLayout | undefined;
  private timeout: number | undefined;
  private frame: number | undefined;
  private requested: CrtMode = false;
  private flat = false;

  constructor(private readonly source: HTMLCanvasElement) {
    this.glass.className = "crt-glass";
    this.glass.hidden = true;
    this.glass.setAttribute("aria-hidden", "true");
    if (this.image && this.horizontal && this.interference) {
      this.glass.append(this.image.canvas, this.interference.canvas);
      source.after(this.glass);
    }
    if (this.cracks) {
      this.cracks.canvas.className = "cracks";
      this.glass.append(this.cracks.canvas);
    }
    this.contrast.addEventListener("change", () => this.present(this.layout, true));
    this.motion.addEventListener("change", this.restartSweep);
    document.addEventListener("visibilitychange", this.restartSweep);
  }

  get active(): boolean {
    return !this.glass.hidden;
  }

  get curved(): boolean {
    return this.active && !this.flat;
  }

  setEnabled(enabled: CrtMode): void {
    this.requested = enabled;
  }

  present(layout: GridLayout | undefined, changed: boolean): void {
    const resized = layout !== this.layout;
    this.layout = layout;
    const { image, horizontal, interference } = this;
    const show =
      !!this.requested &&
      !!layout &&
      this.contrast.matches &&
      !!image &&
      !!horizontal &&
      !!interference;
    const panel = typeof this.requested === "object" ? this.requested.pda : undefined;
    const damage = typeof this.requested === "object" ? this.requested.damage : undefined;
    const flat = !!panel;
    const entering = show && (!this.active || flat !== this.flat);
    if (entering || show !== this.active) {
      this.flat = flat;
      this.glass.classList.toggle("pda", flat);
      this.glass.hidden = !show;
      this.source.toggleAttribute("data-crt", show);
      this.restartSweep();
    }
    if (show && panel && (entering || resized || damage !== this.damage)) {
      this.damage = damage;
      this.drawDamage(panel.width * layout.cellWidth, panel.height * layout.cellHeight, layout);
    }
    if (!show || (!entering && !resized && !changed)) {
      return;
    }

    const { width, height, left, top, cellWidth, cellHeight } = layout;
    if (entering || resized) {
      const bounds = this.source.getBoundingClientRect();
      const scaleX = bounds.width / width;
      const scaleY = bounds.height / height;
      const { style } = this.glass;
      style.left = `${panel ? (left + panel.x * cellWidth) * scaleX : 0}px`;
      style.top = `${panel ? (top + panel.y * cellHeight) * scaleY : 0}px`;
      style.width = `${panel ? panel.width * cellWidth * scaleX : bounds.width}px`;
      style.height = `${panel ? panel.height * cellHeight * scaleY : bounds.height}px`;
    }
    if (flat) {
      return;
    }
    for (const { canvas } of [image, horizontal, interference]) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    }
    horizontal.clearRect(0, 0, width, height);
    image.fillStyle = "#020806";
    image.fillRect(0, 0, width, height);

    const rowStep = stripSize(height);
    const colStep = stripSize(width);
    for (let y = 0; y < height; y += rowStep) {
      const step = Math.min(rowStep, height - y);
      const inset = glassInset(width, height, y);
      horizontal.drawImage(this.source, 0, y, width, step, inset, y, width - 2 * inset, step);
    }
    for (let x = 0; x < width; x += colStep) {
      const step = Math.min(colStep, width - x);
      const inset = glassInset(height, width, x);
      image.drawImage(horizontal.canvas, x, 0, step, height, x, inset, step, height - 2 * inset);
    }
  }

  // Cracks lie on the glass over the text: a thin light line with a dark twin beside it.
  private drawDamage(width: number, height: number, layout: GridLayout): void {
    const { cracks: context, damage } = this;
    if (!context) {
      return;
    }
    context.canvas.width = width;
    context.canvas.height = height;
    if (!damage) {
      return;
    }
    const { cellWidth, cellHeight } = layout;
    const line = Math.max(1, cellWidth / 10);
    context.lineCap = "round";
    context.lineJoin = "round";
    for (const chip of damage.chips) {
      context.beginPath();
      chip.forEach(({ x, y }, index) => {
        if (index) {
          context.lineTo(x * cellWidth, y * cellHeight);
        } else {
          context.moveTo(x * cellWidth, y * cellHeight);
        }
      });
      context.closePath();
      context.fillStyle = "rgb(220 245 235 / 12%)";
      context.fill();
      context.strokeStyle = "rgb(220 245 235 / 55%)";
      context.lineWidth = line;
      context.stroke();
    }
    for (const light of [false, true]) {
      const shift = light ? 0 : line * 0.9;
      for (const { x1, y1, x2, y2, opacity, wide } of damage.cracks) {
        context.strokeStyle = light
          ? `rgb(220 245 235 / ${opacity})`
          : `rgb(0 0 0 / ${opacity * 0.7})`;
        context.lineWidth = line * (wide ? 1.5 : 1);
        context.beginPath();
        context.moveTo(x1 * cellWidth + shift, y1 * cellHeight + shift);
        context.lineTo(x2 * cellWidth + shift, y2 * cellHeight + shift);
        context.stroke();
      }
    }
  }

  private restartSweep = (): void => {
    window.clearTimeout(this.timeout);
    if (this.frame !== undefined) {
      window.cancelAnimationFrame(this.frame);
      this.frame = undefined;
    }
    this.clearInterference();
    if (this.curved && this.motion.matches && !document.hidden) {
      this.scheduleSweep(750);
    }
  };

  private scheduleSweep(delay: number): void {
    this.timeout = window.setTimeout(() => {
      let start: number | undefined;
      const animate = (now: number) => {
        start ??= now;
        const elapsed = now - start;
        const progress = elapsed / CRT_SWEEP_DURATION_MS;
        if (progress >= 1) {
          this.clearInterference();
          this.frame = undefined;
          this.scheduleSweep(Math.max(0, CRT_SWEEP_PERIOD_MS - elapsed));
        } else {
          this.drawInterference(progress);
          this.frame = window.requestAnimationFrame(animate);
        }
      };
      this.frame = window.requestAnimationFrame(animate);
    }, delay);
  }

  private clearInterference(): void {
    const context = this.interference;
    if (context) {
      context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    }
  }

  private drawInterference(progress: number): void {
    const { interference: context, layout } = this;
    if (!context || !layout) {
      return;
    }
    const { width, height, left, top, cols, rows, cellWidth, cellHeight } = layout;
    const radius = Math.min(SWEEP_RADIUS, rows * 0.05);
    const center = progress * (rows + 2 * radius) - radius;
    this.clearInterference();
    context.fillStyle = "#74f8b1";
    const step = stripSize(width);
    for (
      let row = Math.max(0, Math.floor(center - radius));
      row < Math.min(rows, center + radius);
      row += 1
    ) {
      const y = top + row * cellHeight;
      const xInset = glassInset(width, height, y + cellHeight / 2);
      const xScale = (width - 2 * xInset) / width;
      const from = xInset + left * xScale;
      const to = from + cols * cellWidth * xScale;
      context.globalAlpha = interferenceOpacity(row, center, radius);
      for (let x = Math.floor(from / step) * step; x < to; x += step) {
        const min = Math.max(from, x);
        const max = Math.min(to, x + step);
        const inset = glassInset(height, width, x);
        const scale = (height - 2 * inset) / height;
        context.fillRect(min, inset + y * scale, max - min, cellHeight * scale);
      }
    }
    context.globalAlpha = 1;
  }
}
