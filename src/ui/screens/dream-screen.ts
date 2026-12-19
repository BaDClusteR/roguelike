import type { Dream } from "../../content/dreams";
import type { Translator } from "../../i18n";
import type { RunClock } from "../clock";
import { grain } from "../grain";
import { clamp01, rise, smoothStep } from "../half-cells";
import { writeByHand } from "../notebook-paper";
import type { ColorId, Terminal } from "../terminal";
import { print, wrapText } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

const WIDTH = 46;
const FRAME_MS = 66;
const FALL_ASLEEP_MS = 1300;
const WAKING_MS = 3000;
const HINT_AFTER_MS = 6000;
const HINT_MS = 1600;
/** Whole steps keep the slow sky from repainting every cell in every frame. */
const STEPS = 32;
const tones = {
  cold: { glow: "dreamGlow", star: "dreamStar" },
  warm: { glow: "dreamHearth", star: "dreamEmber" },
} as const satisfies Record<Dream["palette"], Record<string, ColorId>>;

/** Two layers of stars; the speed is in cells a second. */
const SKY = [
  { seed: 1104, share: 0.045, speed: 0.11, power: 0.6 },
  { seed: 1204, share: 0.03, speed: 0.2, power: 0.95 },
] as const;

/**
 * How one phrase turns into another: by a press of a key the old letters go out and after a pause
 * the new ones light up; a phrase left alone melts into another in place.
 */
const TURNS = {
  next: {
    time: 3800,
    at: (part: number, order: number) => ({
      old: 1 - rise(part, order * 0.26, order * 0.26 + 0.14),
      fresh: rise(part, 0.54 + order * 0.3, 0.7 + order * 0.3),
    }),
  },
  melt: {
    time: 2600,
    at: (part: number, order: number) => {
      const turn = rise(part, order * 0.6, order * 0.6 + 0.4);
      return { old: 1 - turn * 2, fresh: turn * 2 - 1 };
    },
  },
} as const;

const quantize = (value: number) => Math.round(clamp01(value) * STEPS) / STEPS;
/** Slow reading on purpose: about twice as long as most people need. */
const readingTime = (value: string) => Math.max(2800, 1300 + [...value].length * 85);

export function createDreamScreen(
  stack: ScreenStack,
  text: Translator,
  { lines, palette }: Dream,
  run?: RunClock,
): Screen {
  const { glow, star } = tones[palette];
  // The phrase on the screen; −1 is the moment of falling asleep.
  let index = -1;
  let from = "";
  let to = text.t("ui.dream.asleep");
  let turn: keyof typeof TURNS = "next";
  let part = 1;
  let speed = 1;
  let turns = 0;
  let hurry = false;
  let pending = false;
  let under = false;
  // Milliseconds of the dream and of the moment when the last change was over.
  let now = 0;
  let still = 0;
  let hint = 0;
  let end: number | undefined;
  // Without motion the phrases simply follow one another.
  let calm = !run;
  let stop: (() => void) | undefined;

  function turnTo(value: string, kind: keyof typeof TURNS): void {
    from = to;
    to = value;
    turn = kind;
    part = calm ? 1 : 0;
    speed = 1;
    hurry = false;
    turns += 1;
  }

  function advance(): void {
    pending = under = false;
    index += 1;
    const line = lines[index];
    turnTo(line ? text.t(line.text) : "", "next");
    if (!line && calm) {
      end = now;
    }
  }

  function next(): void {
    if (end !== undefined) {
      if (calm || now > end + WAKING_MS) {
        stack.pop();
      }
    } else if (index >= lines.length || (index < 0 && !calm)) {
      return;
    } else if (part === 1) {
      advance();
    } else {
      // A press in the middle of a change only hurries it: nothing is skipped unread.
      hurry = true;
      pending = under;
    }
  }

  function tick(passed: number): void {
    now += passed;
    if (end !== undefined) {
      return;
    }
    if (part < 1) {
      speed += ((hurry ? 3.2 : 1) - speed) * Math.min(1, passed / 180);
      part = Math.min(1, part + (passed / TURNS[turn].time) * speed);
      still = now;
      return;
    }
    const rest = now - still;
    const line = lines[index];
    // The key is named once, and only to somebody who has been waiting.
    const named = index === 0 && rest + (under ? readingTime(to) : 0) > HINT_AFTER_MS;
    hint = clamp01(hint + (named ? passed : -passed) / HINT_MS);
    if (index < 0) {
      if (rest > FALL_ASLEEP_MS) {
        advance();
      }
    } else if (!line) {
      end = rest > 900 ? now : undefined;
    } else if (pending) {
      advance();
    } else if (line.under && !under && rest > readingTime(to)) {
      under = true;
      turnTo(text.t(line.under), "melt");
    }
  }

  function layPhrase(term: Terminal, value: string): Map<number, string> {
    const rows = wrapText(value, Math.min(WIDTH, term.cols - 4));
    const top = Math.floor(term.rows / 2) - Math.floor(rows.length / 2);
    const cells = new Map<number, string>();
    rows.forEach((row, dy) => {
      const letters = [...row];
      const left = Math.floor((term.cols - letters.length) / 2);
      letters.forEach((ch, dx) => {
        if (ch !== " ") {
          cells.set((top + dy) * term.cols + left + dx, ch);
        }
      });
    });
    return cells;
  }

  /** The letter seen in a cell, if any, and how bright it is. */
  function letterAt(
    cell: number,
    old: string | undefined,
    fresh: string | undefined,
    cols: number,
  ): { ch: string; power: number } | undefined {
    const order = grain(1130 + turns, cell % cols, Math.floor(cell / cols));
    const seen = part === 1 ? { old: 0, fresh: 1 } : TURNS[turn].at(part, order);
    // A letter that fits both phrases stays, but only while the dream itself is changing.
    const stays = turn === "melt" && old === fresh;
    const was = old && !stays ? smoothStep(clamp01(seen.old)) : 0;
    const is = fresh ? (stays ? 1 : smoothStep(clamp01(seen.fresh))) : 0;
    const power = Math.max(was, is);
    const ch = was > is ? old : fresh;
    return power > 0.04 && ch ? { ch: power < 0.3 ? "·" : ch, power } : undefined;
  }

  function drawDream(term: Terminal): void {
    const t = 40 + (calm ? 0 : now / 1000);
    const awake = end === undefined ? 0 : calm ? WAKING_MS : now - end;
    const opened = calm ? 1 : smoothStep(rise(now, 300, 4200));
    const breath = calm ? 0 : Math.sin(t * 0.45) * 0.04;
    const slit = smoothStep(rise(awake, 100, 1900));
    const morning = 1 - smoothStep(rise(awake, 1500, WAKING_MS));
    const first = layPhrase(term, from);
    const second = layPhrase(term, to);
    const middle = { x: (term.cols - 1) / 2, y: (term.rows - 1) / 2 };
    for (let y = 0; y < term.rows; y += 1) {
      const dy = (y - middle.y) / (term.rows * 0.54);
      for (let x = 0; x < term.cols; x += 1) {
        const dx = (x - middle.x) / (term.cols * 0.525);
        const lid = rise(1.04 + breath - dx * dx - dy * dy, 0, 0.7) * opened * (1 - slit);
        // The words stand in a quiet place.
        const quiet = rise(Math.hypot((x - middle.x) / 30, (y - middle.y) / 4.6), 0.7, 1.35);
        const cell = y * term.cols + x;
        const letter = letterAt(cell, first.get(cell), second.get(cell), term.cols);
        const shine = letter ? undefined : starAt(x, y, t);
        const power = letter
          ? letter.power * (1 - slit)
          : (shine?.power ?? 0) * lid * (0.05 + quiet * 0.95);
        const shown = quantize(power);
        const ch = shown > 0 ? (letter?.ch ?? shine?.ch ?? " ") : " ";
        term.put(x, y, ch, star, "dreamLid", shown || 1);
        const light = quantize(glowAt(x, y, t) * lid * (0.5 + quiet * 0.5) * 0.8);
        const reach = slit * term.rows * 0.7 * (1.1 - dx * dx) - Math.abs(y - middle.y);
        const day = slit ? quantize(smoothStep(rise(reach, 0, 7)) * morning * 0.6) : 0;
        const layers = [
          ...(light ? [{ color: glow, opacity: light, backgroundOnly: true as const }] : []),
          ...(day
            ? [{ color: "dreamMorning" as const, opacity: day, backgroundOnly: true as const }]
            : []),
        ];
        if (layers.length) {
          term.tint({ x, y, width: 1, height: 1 }, layers);
        }
      }
    }
    const named = calm ? 1 : smoothStep(hint);
    if (named > 0 && end === undefined) {
      center(term, term.rows - 3, text.t("ui.dream.next"), "faint", named);
    }
  }

  function drawMorning(term: Terminal, after: number): void {
    const shown = (at: number, time = 900) => (calm ? 1 : smoothStep(rise(after, at, at + time)));
    for (let y = 0; y < term.rows; y += 1) {
      print(term, 0, y, " ".repeat(term.cols), "text", "dreamLid");
    }
    const top = Math.floor(term.rows / 2) - 3;
    center(term, top, text.t("ui.dream.awake"), "text", shown(300));
    // Only what was dreamed to its end is remembered.
    const notes = lines
      .slice(0, Math.max(0, index))
      .flatMap(({ note }) => (note ? [text.t(note)] : []));
    center(
      term,
      top + 3,
      text.t(notes.length ? "ui.dream.notes" : "ui.dream.nothing"),
      "dim",
      shown(1700),
    );
    wrapText(notes.join(" · "), term.cols - 8).forEach((line, row) => {
      const left = Math.floor((term.cols - [...line].length) / 2);
      const count = Math.floor(
        (calm ? 1 : rise(after, 2700, 2700 + 55 * line.length)) * line.length,
      );
      writeByHand(term, left, top + 5 + row, [...line].slice(0, count).join(""), "item");
    });
    center(term, term.rows - 3, text.t("ui.dream.close"), "faint", shown(5200));
  }

  return {
    onEnter() {
      let last: number | undefined;
      stop = run?.((ms) => {
        if (ms === undefined) {
          calm = true;
          part = 1;
        } else {
          calm = false;
          tick(last === undefined ? 0 : Math.max(0, Math.min(200, ms - last)));
          last = ms;
        }
        stack.requestRender();
      }, FRAME_MS);
    },
    onExit() {
      stop?.();
    },
    onAction(action) {
      if (action.type === "cancel") {
        if (end === undefined) {
          end = now;
        } else {
          stack.pop();
        }
      } else if (
        (action.type === "wait" && !action.repeat) ||
        action.type === "confirm" ||
        (action.type === "pointer" && action.kind === "click")
      ) {
        next();
      }
    },
    render(term) {
      if (end !== undefined && (calm || now > end + WAKING_MS)) {
        drawMorning(term, now - end - WAKING_MS);
      } else {
        drawDream(term);
      }
    },
  };
}

function center(term: Terminal, y: number, words: string, tone: ColorId, opacity: number): void {
  const shown = quantize(opacity);
  if (shown > 0) {
    const x = Math.floor((term.cols - [...words].length) / 2);
    [...words].forEach((ch, index) => {
      if (ch !== " ") {
        term.put(x + index, y, ch, tone, "dreamLid", shown);
      }
    });
  }
}

/**
 * Every star slides to the next cell at a moment of its own: it goes out in one cell while it comes
 * up in the other, so nothing in the sky ever jumps.
 */
function starAt(x: number, y: number, t: number): { power: number; ch: string } {
  let best = { power: 0, ch: "·" };
  for (const { seed, share, speed, power: full } of SKY) {
    const shift = t * speed;
    const near = Math.floor(x + shift);
    for (let column = near - 1; column <= near + 1; column += 1) {
      if (grain(seed, column, y) > share) {
        continue;
      }
      const own = grain(seed * 7919 + 1, column + 311, y + 97);
      const away = Math.abs(column + own - shift - x);
      const twinkle = 0.65 + 0.35 * Math.sin(t * (0.35 + own * 0.5) + own * 40);
      const power = full * smoothStep(rise(1 - away, 0.36, 0.64)) * twinkle;
      if (power > best.power) {
        best = { power, ch: grain(seed * 104729 + 5, column + 53, y + 211) > 0.82 ? "+" : "·" };
      }
    }
  }
  return best;
}

/** Light drifting across, like a thin cloud. */
function glowAt(x: number, y: number, t: number): number {
  const px = x + t * 0.5;
  const spots =
    Math.sin(px / 12 + Math.sin(y / 5.5 + t * 0.11) * 1.3) +
    Math.sin(y / 4.2 + px / 24 - t * 0.09) +
    Math.sin((px - y * 2.3) / 17 + t * 0.13);
  return rise(spots, -0.6, 2.7);
}
