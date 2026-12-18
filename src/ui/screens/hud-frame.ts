import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import { print, printRight } from "../widgets/text";
import { drawRust, drawSheetEdges, drawStains } from "../hardware";
import type { BloodDot } from "./blood-dots";
import { splat, stream } from "./blood-dots";

const metal = { body: "hudBody", light: "hudLight", dark: "hudDark" } as const;
const RUST = { plate: 0.2, rail: 0.1 };
/** The share of health from which the next stain is there. */
const STAINS = [0.7, 0.55, 0.42, 0.32, 0.24, 0.17, 0.11, 0.06];
/** How much of the blood is seen on the glass, where the numbers are. */
const BLOOD_ON_GLASS = 0.3;

export interface HudFrame {
  /** The location on the upper edge and the room on a small plate under the messages. */
  readonly title: string;
  readonly room?: string;
  /** What is told about the pointed cell. */
  readonly hint?: string;
  /** The rows between the two plates. */
  readonly map: Pick<Rect, "y" | "height">;
  readonly glassRows: { readonly top: number; readonly bottom: number };
  /** From 1 for a healthy hero to 0. */
  readonly health: number;
}

export function hudGlass(
  term: Terminal,
  { map, glassRows }: Pick<HudFrame, "map" | "glassRows">,
): { top: Rect; bottom: Rect } {
  const width = term.cols - 2;
  return {
    top: { x: 1, y: 1, width, height: glassRows.top },
    bottom: { x: 1, y: map.y + map.height + 1, width, height: glassRows.bottom },
  };
}

let stains: { key: string; dots: BloodDot[] } | undefined;

// The stains keep their places: the weaker the hero is, the more of them show.
function blood(term: Terminal, top: number, health: number): readonly BloodDot[] {
  const part = STAINS.filter((limit) => health < limit).length;
  const count = Math.ceil((part * term.cols) / 80);
  const key = `${term.cols}x${term.rows}/${top}/${count}`;
  if (stains?.key !== key) {
    const dots = new Map<string, BloodDot>();
    for (let index = 0; index < count; index += 1) {
      const unit = stream("hud", `blood.${index}`);
      const across = unit();
      const down = unit();
      // Every other stain sits on a corner or a rail: blood from the hands that hold the frame.
      const side = index % 4 === 1 ? 2 : index % 4 === 3 ? term.cols - 3 : undefined;
      const x = side ?? Math.floor(across * term.cols);
      const y = side === undefined ? (down < 0.6 ? top * 2 : term.rows * 2 - 2) : top * 2 + 2;
      splat(dots, unit, x, y);
    }
    stains = { key, dots: [...dots.values()] };
  }
  return stains.dots;
}

/** Rusty metal around the map. The messages and the instruments lie behind glass. */
export function drawHudFrame(term: Terminal, frame: HudFrame): void {
  const { cols, rows } = term;
  const { map, title, room, hint, health } = frame;
  const glass = hudGlass(term, frame);
  const bottom = map.y + map.height;
  const onGlass = (x: number, y: number) =>
    contains(glass.top, { x, y }) || contains(glass.bottom, { x, y });
  const plates = [
    { rect: { x: 0, y: 0, width: cols, height: map.y }, glass: glass.top, seed: "hud.top" },
    {
      rect: { x: 0, y: bottom, width: cols, height: rows - bottom },
      glass: glass.bottom,
      seed: "hud.bottom",
    },
  ];
  for (const { rect, glass } of plates) {
    // The glass already has words on it, so the metal goes around it.
    const { x, y, width } = rect;
    const below = glass.y + glass.height;
    fill(term, { x, y, width, height: glass.y - y }, metal.body);
    fill(term, { x, y: below, width, height: y + rect.height - below }, metal.body);
    fill(term, { x, y: glass.y, width: 1, height: glass.height }, metal.body);
    fill(term, { x: cols - 1, y: glass.y, width: 1, height: glass.height }, metal.body);
  }
  for (const x of [0, cols - 1]) {
    fill(term, { x, y: map.y, width: 1, height: map.height }, metal.body);
  }
  print(term, 2, 0, ` ${title.toUpperCase()} `, "hero", metal.body, cols - 4);
  if (room) {
    const label = ` ${room.toUpperCase()} `;
    const x = 3;
    const y = map.y - 1;
    print(term, x, y, label, "text", "hudLine", cols - 8);
    const end = Math.min(cols - 5, x + [...label].length);
    term.put(x - 1, y, "•", "hudLight", "hudLine");
    term.put(end, y, "•", "hudLight", "hudLine");
  }
  if (hint) {
    printRight(term, cols - 3, bottom, hint, "dim", metal.body);
  }
  for (const { rect, seed } of plates) {
    drawSheetEdges(term, rect, metal);
    drawRust(term, rect, seed, RUST.plate, onGlass);
  }
  for (const x of [0, cols - 1]) {
    drawRust(
      term,
      { x, y: map.y, width: 1, height: map.height },
      `hud.rail.${x ? "right" : "left"}`,
      RUST.rail,
    );
  }
  drawStains(term, blood(term, bottom, health), (x, y) => {
    if (contains(glass.bottom, { x, y })) {
      return BLOOD_ON_GLASS;
    }
    const metalHere = y >= bottom || (y >= map.y && (x === 0 || x === cols - 1));
    return metalHere ? 1 : 0;
  });
}

export const glassColor: ColorId = "hudGlass";
