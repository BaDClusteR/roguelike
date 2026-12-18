import type { Translator } from "../../i18n";
import type { Direction } from "../input/input";
import type { ColorId, Terminal } from "../terminal";
import { MIN_COLUMNS, MIN_ROWS } from "../terminal";
import { centered, contains, fill } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { drawBarcode } from "../widgets/barcode";
import { print } from "../widgets/text";
import type { BloodDot } from "./pda-wear";

export interface PdaButton extends Rect {
  action: "close" | "north" | "south" | "west" | "east";
}

export interface PdaCase {
  readonly charge: number;
  readonly inventoryNumber?: number;
  readonly casing?: "raider";
  // One bit per function key, lowest bit for the leftmost.
  readonly lostKeys?: number;
  readonly blood?: readonly BloodDot[];
  readonly held: ReadonlySet<Direction | "close">;
}

interface Palette {
  readonly shell: ColorId;
  readonly edge: ColorId;
  readonly recess: ColorId;
  readonly label: ColorId;
  readonly print: ColorId;
  readonly key: ColorId;
  readonly off: ColorId;
}

const service: Palette = {
  shell: "pdaShell",
  edge: "pdaEdge",
  recess: "pdaRecess",
  label: "pdaLabel",
  print: "pdaPrint",
  key: "text",
  off: "pdaOff",
};

const raider: Palette = {
  shell: "pdaRaiderShell",
  edge: "pdaRaiderEdge",
  recess: "pdaRaiderRecess",
  label: "pdaRaiderLabel",
  print: "pdaRaiderPrint",
  key: "pdaRaiderKey",
  off: "pdaRaiderRecess",
};

// Blood is translucent, so labels and lights sink under it. In a recess or in the socket
// of a lost key it pools: darker and denser.
const stain = {
  shell: { color: "pdaBlood", thin: 0.55, thick: 0.88 },
  hole: { color: "pdaBloodDark", thin: 0.75, thick: 0.94 },
} as const;

function drawBlood(
  term: Terminal,
  panel: Rect,
  dots: readonly BloodDot[],
  covers: (x: number, y: number, lower: boolean) => boolean,
  holes: readonly Rect[],
): void {
  const cells = new Map<number, { x: number; y: number; upper: number; lower: number }>();
  for (const dot of dots) {
    const x = panel.x + dot.x;
    const y = panel.y + Math.floor(dot.y / 2);
    const lower = dot.y % 2 !== 0;
    if (x < 0 || x >= term.cols || y < 0 || y >= term.rows || !covers(x, y, lower)) {
      continue;
    }
    const index = y * term.cols + x;
    const cell = cells.get(index) ?? { x, y, upper: 0, lower: 0 };
    cell[lower ? "lower" : "upper"] = dot.thick;
    cells.set(index, cell);
  }
  for (const { x, y, upper, lower } of cells.values()) {
    const { color, thin, thick } = holes.some((hole) => contains(hole, { x, y }))
      ? stain.hole
      : stain.shell;
    const opacity = (layer: number) => (layer === 2 ? thick : thin);
    if (!term.supportsHalfBlocks || upper === lower) {
      term.overlayGlyph(x, y, "█", color, opacity(Math.max(upper, lower)));
    } else if (!upper || !lower) {
      term.overlayGlyph(x, y, upper ? "▀" : "▄", color, opacity(upper || lower));
    } else {
      // A thin layer over the whole cell and the thick half under it add up to the thick one.
      term.overlayGlyph(x, y, upper > lower ? "▀" : "▄", color, 1 - (1 - thick) / (1 - thin));
      term.tint({ x, y, width: 1, height: 1 }, [{ color, opacity: thin }]);
    }
  }
}

function barcode(term: Terminal, right: number, y: number, number: number): void {
  // One pair of bits per cell, most significant first. White is zero.
  const bits = number.toString(2).padStart(30, "0");
  const left = right - 16;
  print(term, left, y, "▀".repeat(17), "pdaShell", "whiteLight");
  print(term, left, y + 2, "▀".repeat(17), "whiteLight", "pdaShell");
  term.put(left, y + 1, " ", "pdaOff", "whiteLight");
  term.put(right, y + 1, " ", "pdaOff", "whiteLight");
  drawBarcode(term, left + 1, y + 1, bits, "pdaOff", "whiteLight");
}

export function drawPdaCase(
  term: Terminal,
  text: Translator,
  { charge, inventoryNumber, casing, lostKeys = 0, blood, held }: PdaCase,
): { panel: Rect; buttons: PdaButton[] } {
  const buttons: PdaButton[] = [];
  const tone = casing === "raider" ? raider : service;
  // Center the entire shell, including its one-row shadow. The display sits
  // four rows below the top edge, with seven rows of controls below it.
  const fullHeight = 4 + MIN_ROWS + 7 + 1;
  const full = term.cols >= 99 && term.rows >= fullHeight;
  const screen = centered(term, Math.min(term.cols, MIN_COLUMNS), Math.min(term.rows, MIN_ROWS));
  const panel = full ? { ...screen, y: Math.floor((term.rows - fullHeight) / 2) + 4 } : screen;
  const { x, y, width, height } = panel;
  const end = x + width - 1;
  const below = y + height;
  if (term.cols < 88 || term.rows < 28) {
    return { panel, buttons };
  }
  const side = full ? 8 : 3;
  const left = x - side;
  const right = end + side;
  const top = y - (full ? 4 : 1);
  const bottom = below + (full ? 6 : 1);
  const span = right - left + 1;
  const holes: Rect[] = [];
  // The full housing has cut corners: the outer column is missing on the first and the
  // last row, and the next one is only half a cell there.
  const covers = (col: number, row: number, lower: boolean) => {
    if (
      col < left ||
      col > right ||
      row < top ||
      row > bottom ||
      contains(panel, { x: col, y: row })
    ) {
      return false;
    }
    if (!full || (row !== top && row !== bottom)) {
      return true;
    }
    const inset = Math.min(col - left, right - col);
    return inset > 1 || (inset === 1 && lower === (row === top));
  };
  const stained = () => {
    if (blood?.length) {
      drawBlood(term, panel, blood, covers, holes);
    }
    return { panel, buttons };
  };
  if (full) {
    term.tint({ x: left + 2, y: top + 1, width: span, height: bottom - top + 1 }, [
      { color: "restDark", opacity: 0.9 },
    ]);
  }
  fill(term, { x: left, y: top + 1, width: span, height: bottom - top - 1 }, tone.shell);
  const cut = full ? 2 : 0;
  print(term, left + cut, top, "▀".repeat(span - cut * 2), tone.edge, tone.shell);
  print(term, left + cut, bottom, "▀".repeat(span - cut * 2), tone.shell, tone.recess);
  const info = full ? top + 1 : below;
  const model = text.t("ui.pda.model");
  print(term, x, info, model, tone.label, tone.shell);
  if (inventoryNumber !== undefined) {
    const label = text.t("ui.pda.inventory", { number: String(inventoryNumber) });
    if (full) {
      print(term, x, info + 1, label, tone.print, tone.shell);
    } else {
      print(term, x + model.length + 2, info, label, tone.print, tone.shell);
    }
  }
  const battery = text.t("ui.pda.batteryLabel");
  const network = text.t("ui.pda.networkLabel");
  const netX = end - network.length - 2;
  const chargeX = netX - battery.length - 5;
  term.put(chargeX, info, "●", charge < 15 ? "danger" : "pdaGreen", tone.shell);
  print(term, chargeX + 2, info, battery, tone.print, tone.shell);
  term.put(netX, info, "●", tone.off, tone.shell);
  print(term, netX + 2, info, network, tone.print, tone.shell);
  if (!full) {
    return stained();
  }

  for (const col of [left + 1, right - 1]) {
    term.put(col, top, "▀", "background", tone.shell);
    term.put(col, bottom, "▀", tone.shell, "background");
  }
  fill(term, { x: left - 1, y: y + 3, width: 1, height: 3 }, tone.edge);
  const recess = { x: x - 1, y: y - 1, width: width + 2, height: height + 2 };
  fill(term, recess, tone.recess);
  holes.push(recess);
  for (let col = 0; col < 18; col += 2) {
    term.put(x + 31 + col, info, "▀", tone.recess, tone.shell);
  }
  for (const col of [left + 2, right - 2]) {
    for (const row of [info, bottom - 1]) {
      term.put(col, row, "+", tone.edge, tone.shell);
    }
    for (let row = y + 5; row <= y + 19; row += 2) {
      print(term, col === left + 2 ? col : col - 2, row, "━━━", tone.recess, tone.shell);
    }
  }
  print(term, x + 34, bottom - 1, "▀".repeat(12), tone.recess, tone.shell);
  if (inventoryNumber !== undefined) {
    barcode(term, end, below + 2, inventoryNumber);
  }
  function key(
    col: number,
    row: number,
    size: number,
    label: string,
    action?: PdaButton["action"],
    lost = false,
  ) {
    const area = { x: col, y: row, width: size, height: 1 };
    if (lost) {
      // The key is gone, but the contact under it still answers a press.
      fill(term, area, tone.recess);
      holes.push(area);
    } else {
      const value = (" ".repeat(Math.floor((size - label.length) / 2)) + label).padEnd(size);
      const pressed = action && held.has(action);
      print(
        term,
        col,
        row,
        value,
        pressed ? tone.recess : action === "close" ? "terminalError" : tone.key,
        pressed ? tone.label : tone.edge,
      );
    }
    if (action) {
      buttons.push({ ...area, action });
    }
  }
  const keysY = below + 3;
  key(x + 5, keysY - 1, 3, "↑", "north");
  key(x + 1, keysY, 3, "←", "west");
  const hub = { x: x + 5, y: keysY, width: 3, height: 1 };
  fill(term, hub, tone.recess);
  holes.push(hub);
  key(x + 9, keysY, 3, "→", "east");
  key(x + 5, keysY + 1, 3, "↓", "south");
  const functions = ["memoryKey", "channelKey", "connectKey", "powerKey"] as const;
  functions.forEach((name, index) => {
    const lost = (lostKeys & (1 << index)) !== 0;
    const action = name === "powerKey" ? "close" : undefined;
    key(x + 14 + index * 11, keysY, 9, text.t(`ui.pda.${name}`), action, lost);
  });
  return stained();
}
