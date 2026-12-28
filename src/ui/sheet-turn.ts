import { grain } from "./grain";
import { clamp01, rise, smoothStep } from "./half-cells";
import type { MemoryTerminal } from "./memory-terminal";
import type { ColorId, Terminal, Tint } from "./terminal";
import type { Rect } from "./widgets/box";

/**
 * Sheets of the clipboard that go over its clip as bent paper. Every column of a sheet is a curve
 * seen from the side: it starts under the jaw, bends, rises towards the reader and falls behind the
 * board. The curve is lit, put in perspective and laid out in half-cell dots.
 */
export interface FlyingSheet {
  /** Its place in the pile, from the top one. */
  readonly index: number;
  /** 0 lies flat, 1 hangs over the back of the board. */
  readonly phase: number;
  /** The whole screen as it was drawn while this sheet lay flat. */
  readonly face: MemoryTerminal;
}

interface Point {
  /** Rows along the paper from the jaw. */
  readonly at: number;
  readonly down: number;
  readonly near: number;
  readonly angle: number;
}

type Layer = readonly [color: ColorId, opacity: number];

const STEP = 0.2;
const CAMERA = 78;
const LIGHT = { up: 0.5, front: 0.86 };
const UPPER = 3;
const LOWER = 12;
const HIDDEN = -1;
/** A paper as good as flat repeats its picture to the letter. */
const FLAT = 0.01;

const between = (from: number, to: number, part: number) => from + (to - from) * part;
const smooth = (value: number) => smoothStep(clamp01(value));

/** The jaw holds the first row, and the paper ends above the lower edge of the board. */
const paperOf = ({ x, y, width, height }: Rect): Rect => ({
  x: x + 1,
  y: y + 2,
  width: width - 2,
  height: height - 3,
});

function sideView(length: number, phase: number, top: number, order: number): Point[] {
  const rest = 0.36 + order * 0.05;
  // The first bend starts at the free edge, wide and soft, and is drawn up to the jaw.
  const pull = smooth(phase / 0.74);
  const bend = between(length, 0, pull ** 0.82);
  const soft = between(length * 0.72, Math.PI * rest, pull ** 1.5);
  // The second one drops the free part behind the board.
  const drop = smooth((phase - 0.4) / 0.6);
  const fall = between(length * 0.98, top, drop ** 0.62);
  const round = between(length * 0.6, Math.PI * 0.55, drop ** 0.9);
  const points: Point[] = [];
  let down = 0;
  let near = 0;
  for (let at = 0; at <= length + STEP / 2; at += STEP) {
    const angle = Math.PI * (smooth((at - bend) / soft) + (drop ? smooth((at - fall) / round) : 0));
    points.push({ at, down, near, angle });
    down += Math.cos(angle) * STEP;
    near += Math.sin(angle) * STEP;
  }
  return points;
}

/** Which bit of which sheet is seen in every dot. */
class Paper {
  readonly at: Float32Array;
  readonly col: Int16Array;
  readonly angle: Float32Array;
  readonly near: Float32Array;

  constructor(size: number) {
    this.at = new Float32Array(size);
    this.col = new Int16Array(size).fill(-1);
    this.angle = new Float32Array(size);
    this.near = new Float32Array(size);
  }

  has(dot: number): boolean {
    return (this.col[dot] ?? -1) >= 0;
  }

  copy(from: number, to: number): void {
    this.at[to] = this.at[from]!;
    this.col[to] = this.col[from]!;
    this.angle[to] = this.angle[from]!;
    this.near[to] = this.near[from]!;
  }
}

function layPaper(
  term: Terminal,
  board: Rect,
  depth: Float32Array,
  { index, phase }: FlyingSheet,
  top: number,
): Paper {
  const { cols } = term;
  const dots = term.rows * 2;
  const sheet = paperOf(board);
  const middle = { x: board.x + board.width / 2, y: board.y + board.height * 0.55 };
  const air = Math.sin(Math.PI * phase);
  const skew = [0, 1, -1, 1][index % 4]! * phase;
  const over = (index * 0.12 + 0.1) * (phase > 0.5 ? 1 : -1);
  const paper = new Paper(cols * dots);
  const curves = new Map<number, Point[]>();
  for (let col = 0; col < sheet.width; col += 1) {
    // The right corner is the one being pulled, so it goes ahead of the left one.
    const key = Math.round(clamp01(phase + (col / sheet.width - 0.6) * 0.12 * air) * 400);
    let curve = curves.get(key);
    if (!curve) {
      curve = sideView(sheet.height, key / 400, top, index);
      curves.set(key, curve);
    }
    for (let step = 1; step < curve.length; step += 1) {
      const from = curve[step - 1]!;
      const to = curve[step]!;
      // What has gone behind the board is hidden by it.
      if (to.angle > Math.PI * 1.55 && to.near < 1) {
        continue;
      }
      const zoom = CAMERA / (CAMERA - Math.min(50, to.near));
      const before = CAMERA / (CAMERA - Math.min(50, from.near));
      const a = middle.y + (sheet.y + from.down - middle.y) * before;
      const b = middle.y + (sheet.y + to.down - middle.y) * zoom;
      const first = Math.max(0, Math.round(Math.min(a, b) * 2));
      const last = Math.min(dots - 1, Math.max(first, Math.round(Math.max(a, b) * 2) - 1));
      const left = middle.x + (sheet.x + skew + col - middle.x) * zoom;
      const x0 = Math.max(0, Math.round(left));
      const x1 = Math.min(cols - 1, Math.max(x0, Math.round(left + zoom) - 1));
      const near = to.near + 0.02 + over;
      for (let y = first; y <= last; y += 1) {
        // The exact place of the paper in the middle of this dot.
        const at = b === a ? to.at : from.at + clamp01(((y + 0.5) / 2 - a) / (b - a)) * STEP;
        for (let x = x0; x <= x1; x += 1) {
          const dot = y * cols + x;
          if (near >= depth[dot]!) {
            depth[dot] = near;
            paper.at[dot] = at;
            paper.col[dot] = col;
            paper.angle[dot] = to.angle;
            paper.near[dot] = to.near;
          }
        }
      }
    }
  }
  mend(paper, cols, dots, depth);
  return paper;
}

/** Rounding leaves pinholes between neighbour columns: they take the paper from both sides. */
function mend(paper: Paper, cols: number, dots: number, depth: Float32Array): void {
  const near = (dot: number) => (paper.has(dot) ? paper.near[dot]! : -9);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let dot = cols; dot < cols * (dots - 1); dot += 1) {
      const own = near(dot) + 1.5;
      const beside = Math.min(near(dot - 1), near(dot + 1)) > own;
      if (
        (beside || Math.min(near(dot - cols), near(dot + cols)) > own) &&
        near(beside ? dot - 1 : dot - cols) + 0.5 >= depth[dot]!
      ) {
        paper.copy(beside ? dot - 1 : dot - cols, dot);
      }
    }
  }
}

/** The sheet in the air darkens what lies right below its lower edge. */
function castShadow(term: Terminal, board: Rect, paper: Paper, depth: Float32Array): void {
  const { cols, rows } = term;
  const end = (board.y + board.height) * 2 - 2;
  for (let x = board.x + 1; x < board.x + board.width - 1; x += 1) {
    let y = rows * 2 - 1;
    while (y >= 0 && !paper.has(y * cols + x)) {
      y -= 1;
    }
    if (y < 0) {
      continue;
    }
    const near = paper.near[y * cols + x]!;
    const reach = 1.2 + Math.min(16, Math.max(0, near) * 1.1);
    for (let at = y + 1; at < end && at - y <= reach * 1.6; at += 1) {
      // Paper that is closer to the reader than the sheet above it stays lit.
      if (depth[at * cols + x]! > near + 0.5) {
        continue;
      }
      const dark = (0.3 + 0.32 * clamp01(near / 3)) * Math.exp((-(at - y) / reach) * 1.4);
      term.tint({ x, y: at >> 1, width: 1, height: 1 }, [
        { color: "background", opacity: round(dark), quarters: at % 2 ? LOWER : UPPER },
      ]);
    }
  }
}

const round = (opacity: number) => Math.round(opacity * 48) / 48;

/** The layers of a drawn cell that reach into one of its halves. */
function halfOf(layers: readonly Tint[] | undefined, half: number): Layer[] {
  return (layers ?? []).flatMap(({ color, opacity, quarters, band }): Layer[] => {
    const inBand = !band || (half === UPPER ? band[0] < 0.4 : band[1] > 0.6);
    return inBand && (quarters ?? half) & half ? [[color, opacity]] : [];
  });
}

/** Draws the sheets that have left the pile over a board with the sheet that lies open. */
export function drawTurnedSheets(
  term: Terminal,
  board: Rect,
  sheets: readonly FlyingSheet[],
): void {
  const { cols, rows } = term;
  const depth = new Float32Array(cols * rows * 2).fill(HIDDEN);
  const flying = sheets.filter(({ phase }) => phase > 0);
  // Sheets still lying low go first, so that the pile over the clip throws its shadow on them.
  const order = [
    ...flying.filter(({ phase }) => phase < 0.5).reverse(),
    ...flying.filter(({ phase }) => phase >= 0.5),
  ];
  for (const sheet of order) {
    drawSheet(term, board, depth, sheet);
  }
}

function drawSheet(term: Terminal, board: Rect, depth: Float32Array, sheet: FlyingSheet): void {
  const { cols, rows } = term;
  const { index, phase, face } = sheet;
  const area = paperOf(board);
  // The upper edge of the pile over the clip: the outer sheets hang a little lower.
  const top = Math.min(board.y + 0.5, 0.9) + 2.3 - Math.min(index, 3) * 0.5;
  const settled = smooth((phase - 0.6) / 0.4);
  const paper = layPaper(term, board, depth, sheet, top);
  castShadow(term, board, paper, depth);

  const sourceRow = (dot: number) => Math.floor(area.y + paper.at[dot]! + 1e-4);
  const layersOf = (dot: number): Layer[] => {
    const at = paper.at[dot]!;
    const col = paper.col[dot]!;
    const angle = paper.angle[dot]!;
    const source = face.cellAt(area.x + col, sourceRow(dot));
    const facing = Math.cos(angle) >= 0;
    const lit = (LIGHT.up * Math.sin(angle) + LIGHT.front * Math.cos(angle)) * (facing ? 1 : -1);
    const layers: Layer[] = [];
    if (facing) {
      const half = (area.y + at) % 1 < 0.5 ? UPPER : LOWER;
      layers.push([source?.bg ?? "background", 1], ...halfOf(source?.layers, half));
      const away = lit - LIGHT.front;
      layers.push(away > 0 ? ["clipBody", away * 2.2] : ["background", -away * 0.7]);
    } else {
      layers.push(["boardSheet", 1]);
      if (lit > 0) {
        const fiber = grain(83 + index, col, Math.floor(at * 2)) * 0.05;
        layers.push(["boardBack", lit ** 1.8 * 0.95 + fiber]);
      } else {
        layers.push(["background", -lit * 1.4]);
      }
      // At rest the paper goes round: light on top, a dark crease at the jaw.
      layers.push(["background", (1 - clamp01(at / 1.5)) * 0.6 * settled]);
      layers.push(["clipLight", (1 - clamp01(Math.abs(at - top + 0.4) / 0.8)) * 0.22 * settled]);
      // The clip pushes the paper out a little: a lit side, a shaded one.
      const aside = area.x + col + 0.5 - board.x - board.width / 2;
      if (Math.abs(Math.abs(aside) - 6) < 1.5 && at < top) {
        layers.push([aside < 0 ? "clipLight" : "background", 0.09 * settled]);
      }
      // The writing shows through.
      if (source && source.ch !== " ") {
        layers.push(["background", 0.14 * (1 - settled)]);
      }
    }
    if (at > area.height - 0.3 || (!facing && (col === 0 || col === area.width - 1))) {
      layers.push(["clipLight", 0.35 * clamp01(phase * 7)]);
    }
    return layers;
  };

  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const upper = 2 * y * cols + x;
      const lower = upper + cols;
      const both = paper.has(upper) && paper.has(lower);
      if (!both) {
        const dot = paper.has(upper) ? upper : lower;
        if (paper.has(dot)) {
          term.letter(x, y, " ", "text");
          const quarters = dot === upper ? UPPER : LOWER;
          term.tint({ x, y, width: 1, height: 1 }, tints(layersOf(dot), quarters));
        }
        continue;
      }
      const row = Math.floor(area.y + (paper.at[upper]! + paper.at[lower]!) / 2);
      const source = face.cellAt(area.x + paper.col[upper]!, row);
      const flat = paper.angle[lower]! < FLAT && paper.angle[upper]! < FLAT && row === y && source;
      if (flat) {
        term.put(x, y, source.ch, source.fg, source.bg, source.opacity, source.haze);
        if (source.layers) {
          term.tint({ x, y, width: 1, height: 1 }, source.layers);
        }
        continue;
      }
      // The words stay on their paper: they ride up with it and get squeezed as it turns away.
      const turned = Math.min(Math.cos(paper.angle[upper]!), Math.cos(paper.angle[lower]!));
      const above = upper - cols;
      const twice =
        (paper.has(above) &&
          paper.has(above - cols) &&
          Math.floor(area.y + (paper.at[above]! + paper.at[above - cols]!) / 2) === row) ||
        (x > 0 && paper.col[upper - 1] === paper.col[upper]);
      const word = turned >= 0.3 && !twice && source ? source : undefined;
      const upperLayers = layersOf(upper);
      const lowerLayers = layersOf(lower);
      const base = upperLayers[0]![0];
      const opacity = (word?.opacity ?? 1) * (1 - (1 - turned) * 0.75);
      term.put(x, y, word?.ch ?? " ", word?.fg ?? "text", base, word ? round(opacity) : 1);
      // One tone for the whole lowest line, or its letters would stand in boxes.
      if (row === area.y + area.height - 1 && paper.col[upper]! < area.width - 12) {
        const whole = [
          ...tints(upperLayers.slice(1)),
          ...tints(lowerLayers.slice(1), undefined, 0.5),
        ];
        term.tint({ x, y, width: 1, height: 1 }, whole);
        continue;
      }
      term.tint({ x, y, width: 1, height: 1 }, [
        ...tints(upperLayers.slice(1), UPPER),
        ...tints(lowerLayers.slice(lowerLayers[0]![0] === base ? 1 : 0), LOWER),
      ]);
    }
  }
}

function tints(layers: readonly Layer[], quarters?: number, share = 1): Tint[] {
  return layers.flatMap(([color, value]): Tint[] => {
    const opacity = round(clamp01(value * share));
    return opacity > 0
      ? [{ color, opacity, backgroundOnly: true, ...(quarters && { quarters }) }]
      : [];
  });
}

/** Side of the bent corner in dots: half a row each. */
const EAR = 8;

export const earOf = ({ x, y, width, height }: Rect): Rect => ({
  x: x + width - 22,
  y: y + height - 6,
  width: 21,
  height: 5,
});

/** The lower right corner is bent towards the reader: there is another sheet below. */
export function drawEar(term: Terminal, board: Rect, shown: number): void {
  const size = Math.round(EAR * shown);
  if (size < 2) {
    return;
  }
  const right = board.x + board.width - 2;
  const bottom = (board.y + board.height) * 2 - 3;
  const dot = (dx: number, dy: number, layers: readonly Layer[]) => {
    const y = bottom - dy;
    term.tint(
      { x: right - dx, y: y >> 1, width: 1, height: 1 },
      tints(layers, y % 2 ? LOWER : UPPER),
    );
  };
  for (let y = (bottom - size) >> 1; y <= bottom >> 1; y += 1) {
    for (let dx = 0; dx <= size; dx += 1) {
      term.letter(right - dx, y, " ", "text");
    }
  }
  for (let dy = 0; dy <= size; dy += 1) {
    for (let dx = 0; dx <= size; dx += 1) {
      const over = dx + dy - size;
      if (over < 0) {
        const far = (dx + dy) / size;
        dot(dx, dy, [
          ["boardSheet", 1],
          ["background", 0.25 + 0.7 * far],
        ]);
      } else {
        dot(dx, dy, [
          ["clipDark", 1],
          ["clipLight", (1 - over / size) ** 1.4 * 0.62],
        ]);
      }
    }
  }
  for (let step = 0; step <= size; step += 1) {
    dot(size + 1, step, [["background", 0.5]]);
    dot(step, size + 1, [["background", 0.5]]);
  }
}

/* ───────── The pile ───────── */

export type AnimatePile = (
  duration: number,
  paint: (progress: number | undefined) => void,
) => () => void;

const TIME = { over: 560, back: 520, gap: 85 };

interface Sheet {
  phase: number;
  to: 0 | 1;
  from: number;
  start: number;
  time: number;
}

/** The sheets of one part under the clip. Each goes its own way, so several can be in the air. */
export function createSheetPile(animate: AnimatePile | undefined, repaint: () => void) {
  let sheets: Sheet[] = [];
  let clock = 0;
  let stopClock: (() => void) | undefined;
  let landed: (() => void) | undefined;

  function settle(): void {
    stopClock?.();
    stopClock = undefined;
    for (const sheet of sheets) {
      sheet.phase = sheet.to;
    }
    const done = landed;
    landed = undefined;
    done?.();
  }

  function advance(): void {
    for (const sheet of sheets) {
      const spent = clamp01((clock - sheet.start) / sheet.time);
      // Up it goes with a pull of the hand; down it falls and lands on a cushion of air.
      const eased = sheet.to
        ? between(spent, smooth(spent), 0.55)
        : between(smooth(spent), 1 - (1 - spent) ** 2, 0.35);
      if (sheet.phase !== sheet.to) {
        sheet.phase = spent >= 1 ? sheet.to : between(sheet.from, sheet.to, eased);
      }
    }
  }

  function run(): void {
    if (!animate) {
      settle();
      return;
    }
    stopClock?.();
    const base = clock;
    const moving = sheets.filter(({ phase, to }) => phase !== to);
    const length = Math.max(1, ...moving.map(({ start, time }) => start + time - base));
    stopClock = animate(length, (progress) => {
      if (progress === undefined) {
        clock = base + length;
        settle();
      } else {
        clock = base + progress * length;
        advance();
      }
      repaint();
    });
  }

  function send(index: number, to: 0 | 1, delay = 0): void {
    const sheet = sheets[index];
    if (sheet) {
      const way = Math.abs(to - sheet.phase);
      const time = (to ? TIME.over : TIME.back) * Math.max(0.35, way);
      sheets[index] = { phase: sheet.phase, from: sheet.phase, to, start: clock + delay, time };
    }
  }

  const page = () => sheets.filter(({ to }) => to === 1).length;

  function goTo(target: number): void {
    const now = page();
    const steps = Math.abs(target - now);
    for (let step = 0; step < steps; step += 1) {
      send(target > now ? now + step : now - 1 - step, target > now ? 1 : 0, step * TIME.gap);
    }
    if (steps) {
      run();
    }
  }

  return {
    /** The sheet that lies open or will as soon as everything has landed. */
    page,
    /** How far each sheet above the last one has gone. */
    phases: (): readonly number[] => sheets.map(({ phase }) => phase),
    /** The lowest line and the corner of a sheet come out only after the one above has left. */
    freed: (index: number): number =>
      index > 0 ? Math.round(smooth(rise(sheets[index - 1]?.phase ?? 1, 0.3, 0.6)) * 8) / 8 : 1,
    /** A pile with this many sheets. What is over the clip stays there if it can. */
    fit(count: number): void {
      if (count - 1 !== sheets.length && !landed) {
        const over = Math.min(page(), count - 1);
        settle();
        sheets = Array.from({ length: Math.max(0, count - 1) }, (_, index) => {
          const to = index < over ? 1 : 0;
          return { phase: to, from: to, to, start: 0, time: 1 };
        });
      }
    },
    goTo,
    /** All sheets fall back; `done` is called when the last one lies. */
    home(done: () => void): void {
      if (sheets.every(({ phase }) => phase === 0)) {
        done();
        return;
      }
      landed = done;
      goTo(0);
    },
    settle,
  };
}
