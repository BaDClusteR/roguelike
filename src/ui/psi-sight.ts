import type { Point } from "../sim/core/geometry";
import { chebyshevDistance } from "../sim/core/geometry";
import { grain } from "./grain";
import type { CellPosition, Terminal, Tint } from "./terminal";
import type { Rect } from "./widgets/box";
import { contains } from "./widgets/box";

/** What the world shows while the Courier listens to what is left of the gift. */
export interface PsiSight {
  readonly hero: Point;
  /** How far the chosen ability goes; nothing for one that stays with the Courier. */
  readonly range?: number;
  /** Milliseconds of the pulse. */
  readonly now: number;
  /** A creature or a thing is on the cell. */
  readonly something: (point: Point) => boolean;
  /** Whether a thought gets there: no wall and no shut door in between. */
  readonly open: (point: Point) => boolean;
  readonly targets: readonly Point[];
}

const PULSE_MS = 700;

function eachCell(area: Rect, origin: Point, visit: (cell: CellPosition, at: Point) => void) {
  for (let y = 0; y < area.height; y += 1) {
    for (let x = 0; x < area.width; x += 1) {
      visit({ x: area.x + x, y: area.y + y }, { x: origin.x + x, y: origin.y + y });
    }
  }
}

const at = ({ x, y }: CellPosition): Rect => ({ x, y, width: 1, height: 1 });

/**
 * The light goes out: the floor and the walls sink into the dark, the things and the creatures stay
 * in sight, only paler. What the ability reaches breathes on the floor, brighter along its border.
 */
export function drawPsiSight(term: Terminal, area: Rect, origin: Point, sight: PsiSight): void {
  const { hero, range, something, open, targets } = sight;
  const breath = 0.75 + Math.sin(sight.now / PULSE_MS) * 0.25;
  eachCell(area, origin, (cell, point) => {
    const away = chebyshevDistance(hero, point);
    if (away === 0) {
      // The Courier is the only light there is left.
      term.tint(at(cell), [{ color: "background", opacity: 0.9, backgroundOnly: true }]);
      const own = range === undefined ? 0.75 : 0.35;
      term.tint(at(cell), [{ color: "psiDim", opacity: own * breath, backgroundOnly: true }]);
      return;
    }
    if (something(point)) {
      term.fade(cell.x, cell.y, 0.35);
      term.tint(at(cell), [
        { color: "background", opacity: 0.9, backgroundOnly: true },
        { color: "background", opacity: 0.22 },
      ]);
    } else {
      term.tint(at(cell), [{ color: "background", opacity: 0.68 }]);
    }
    if (range !== undefined && away <= range && open(point)) {
      const opacity = (away === range ? 0.62 : 0.24) * breath;
      term.tint(at(cell), [{ color: "psiDim", opacity, backgroundOnly: true }]);
    }
  });
  for (const target of targets) {
    for (const [side, ch] of [
      [-1, "‹"],
      [1, "›"],
    ] as const) {
      const point = { x: target.x + side, y: target.y };
      const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
      if (!contains(area, cell)) {
        continue;
      }
      if (something(point) || chebyshevDistance(hero, point) === 0) {
        term.overlayGlyph(cell.x, cell.y, ch, "psi", 0.8);
      } else {
        term.letter(cell.x, cell.y, ch, "psi");
      }
    }
  }
}

export interface PsiWave {
  readonly from: Point;
  /** Without it nothing goes out: what is around gathers at the Courier. */
  readonly range?: number;
  /** From 0 to 1. */
  readonly progress: number;
}

/** How many cells the wave goes on past its reach while it dies away. */
const PAST_REACH = 1.5;
const GATHER_RADIUS = 3.5;

/** A cell is about twice as high as it is wide, so a round wave is counted in rows. */
function roundDistance(from: Point, { x, y }: Point): number {
  return Math.hypot(x - from.x, (y - from.y) * 1.6);
}

/** The thought leaves the Courier and runs over everything it can get to, or the other way round. */
export function drawPsiWave(
  term: Terminal,
  area: Rect,
  origin: Point,
  { from, range, progress }: PsiWave,
  open: (point: Point) => boolean,
): void {
  const going = 1 - (1 - progress) ** 1.8;
  const out = range !== undefined;
  const front = out ? going * (range * 1.3 + PAST_REACH) : (1 - going) * GATHER_RADIUS;
  const left = out ? 1 - progress ** 2 : Math.sin(Math.PI * Math.min(1, progress * 1.1));
  eachCell(area, origin, (cell, point) => {
    const distance = roundDistance(from, point);
    if (distance > (out ? front + 1 : GATHER_RADIUS) || (distance > 0 && !open(point))) {
      return;
    }
    const ragged = (grain(from.x * 13 + from.y, point.x, point.y) - 0.5) * 0.7;
    const behind = (front - distance) * (out ? 1 : -1) + ragged;
    const layers: Tint[] = [];
    if (distance === 0) {
      layers.push({
        color: "psi",
        opacity: 0.7 * (out ? 1 - progress : progress * left),
        backgroundOnly: true,
      });
    } else if (behind >= 0 && behind < 1) {
      layers.push({ color: "psi", opacity: 0.6 * left });
    } else if (behind >= 1 && behind < 3.5) {
      layers.push({ color: "psiDim", opacity: 0.55 * left * (1 - (behind - 1) / 2.5) });
    }
    if (layers.length) {
      term.tint(at(cell), layers);
    }
  });
}
