import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import { effectiveStats } from "../../sim/rules/combat";
import { lockPlace } from "../../sim/security/codes";
import type { CodeLock } from "../../sim/security/types";
import { hashString } from "../../sim/core/hash";
import type { ContentRegistry } from "../../sim/templates";
import { notedCodes, UNKNOWN_PLACE } from "../found-codes";
import type { NotedCode } from "../found-codes";
import { grain } from "../grain";
import { drawRust, drawSheetEdges } from "../hardware";
import { keypadLook, keypadPast, keypadStyles, wornVisibility } from "../keypad-look";
import { drawSheet, writeByHand } from "../notebook-paper";
import type { ColorId, Terminal } from "../terminal";
import { contains } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { DIGIT_WIDTH, drawDigit } from "../widgets/seven-segment";
import { print, wrapText } from "../widgets/text";
import type { Screen } from "./screen-stack";

/** Blinks of the lamp: four for an answer, three before the panel lets the player run. */
const ANSWER_PHASES = 7;
const ALARM_PHASES = 5;
const HELD_MS = 140;
const TYPING_MS = 130;
const PEN_STEPS = 6;
const PEN_MS = 60;

const UPPER = 3;
const LOWER = 12;
const KEY = { width: 10, height: 3, step: 11 };
const KEYS_WIDTH = 2 * KEY.step + KEY.width;
const LEAF = { width: 32, gap: 3, place: 12 };

/** Rows of the panel from its top. The low one is for small windows. */
const layouts = {
  tall: { height: 31, plate: 1, glass: 3, lamps: 12, keys: 15, keyStep: 4 },
  low: { height: 24, plate: 0, glass: 1, lamps: 10, keys: 11, keyStep: 3 },
} as const;

const keys = [1, 2, 3, 4, 5, 6, 7, 8, 9, "clear", 0, "submit"] as const;
type Key = (typeof keys)[number];

/** Half a cell of solid color over everything that is already there. */
function dot(term: Terminal, x: number, half: number, color: ColorId, opacity = 1): void {
  term.tint({ x, y: Math.floor(half / 2), width: 1, height: 1 }, [
    { color, opacity, quarters: half % 2 === 0 ? UPPER : LOWER },
  ]);
}

export function createKeypadScreen(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  execute: (command: Command) => ReturnType<Game["execute"]>,
  schedule?: (ms: number, clear: () => void) => () => void,
  blinks: () => boolean = () => true,
): Screen {
  let indicator: "open" | "error" | undefined;
  let cancelIndicator: (() => void) | undefined;
  let cancelClosing: (() => void) | undefined;
  let buttons: { key: Key; rect: Rect }[] = [];
  let selected: Key = 1;
  let held: Key | undefined;
  let release: (() => void) | undefined;
  let stopTyping: (() => void) | undefined;
  let stopPen: (() => void) | undefined;
  // The code that has just been refused burns red for a moment.
  let refused = "";
  // How much of the line over the used code is already drawn.
  let struck = 1;
  let notes: { digits: string; rect: Rect }[] = [];
  const actor = game.state.core.playerId;

  function send(command: Command): void {
    const before = game.state.core.interaction;
    const result = execute(command);
    const session = game.state.core.interaction;
    if (session?.kind === "keypad" && !session.status) {
      showIndicator(undefined);
    }
    if (
      result.ok &&
      command.type === "keypadSubmit" &&
      session?.kind === "keypad" &&
      session.status
    ) {
      refused = before?.kind === "keypad" ? before.entered : "";
      if (blockedFor() > 0) {
        // After the third blink the panel lets the player run.
        showIndicator(session.status, ALARM_PHASES, () => {
          cancelClosing = undefined;
          send({ type: "endInteraction", actor });
        });
      } else {
        showIndicator(session.status);
      }
      if (session.status === "open") {
        crossOut();
      }
    }
  }

  function blockedFor(): number {
    const { core, location } = game.state;
    const session = core.interaction;
    const door = session?.kind === "keypad" ? location.doors?.[session.cell] : undefined;
    return Math.max(0, (door?.codeLockedUntil ?? 0) - core.time);
  }

  function showIndicator(status: typeof indicator, count = ANSWER_PHASES, done?: () => void): void {
    cancelIndicator?.();
    indicator = status;
    if (status && schedule) {
      const phases = blinks() ? count : 1;
      const set = (phase: number) => {
        indicator = phase % 2 === 0 ? status : undefined;
        if (phase < phases) {
          cancelIndicator = schedule(phases === 1 ? 1400 : 200, () => set(phase + 1));
        } else {
          cancelIndicator = undefined;
          if (done) {
            cancelClosing = schedule(200, done);
          }
        }
      };
      set(0);
    }
  }

  function crossOut(): void {
    stopPen?.();
    stopPen = undefined;
    struck = schedule && blinks() ? 0 : 1;
    const draw = () => {
      struck = Math.min(1, struck + 1 / PEN_STEPS);
      stopPen = struck < 1 ? schedule?.(PEN_MS, draw) : undefined;
    };
    if (struck < 1) {
      stopPen = schedule?.(PEN_MS, draw);
    }
  }

  function typeCode(digits: string): void {
    stopTyping?.();
    send({ type: "keypadClear", actor });
    const next = (index: number) => {
      stopTyping = undefined;
      if (index < digits.length) {
        push(Number(digits[index]) as Key);
        if (schedule) {
          stopTyping = schedule(TYPING_MS, () => next(index + 1));
        } else {
          next(index + 1);
        }
      }
    };
    next(0);
  }

  function press(key: Key): void {
    stopTyping?.();
    stopTyping = undefined;
    push(key);
  }

  function push(key: Key): void {
    selected = key;
    release?.();
    held = schedule ? key : undefined;
    release = schedule?.(HELD_MS, () => {
      held = undefined;
      release = undefined;
    });
    if (key === "clear") {
      send({ type: "keypadClear", actor, backspace: true });
    } else if (key === "submit") {
      send({ type: "keypadSubmit", actor });
    } else {
      send({ type: "keypadPress", actor, digit: key });
    }
  }

  return {
    transparent: true,
    acceptsText: true,
    onEnter() {
      const session = game.state.core.interaction;
      if (session?.kind === "keypad") {
        showIndicator(session.status);
      }
    },
    onExit() {
      cancelClosing?.();
      cancelIndicator?.();
      stopTyping?.();
      stopPen?.();
      release?.();
    },
    onAction(action) {
      if (action.type === "cancel") {
        send({ type: "endInteraction", actor });
      } else if (action.type === "confirm") {
        press("submit");
      } else if (action.type === "editText" && action.key === "backspace") {
        press("clear");
      } else if (action.type === "text" && /^[0-9]$/u.test(action.text)) {
        press(Number(action.text) as Key);
      } else if (action.type === "selectNumber") {
        press(action.number as Key);
      } else if (action.type === "wait" || (action.type === "text" && action.text === " ")) {
        press(selected);
      } else if (action.type === "move") {
        const index = keys.indexOf(selected);
        const column = Math.min(
          2,
          Math.max(
            0,
            (index % 3) + Number(action.direction === "east") - Number(action.direction === "west"),
          ),
        );
        const row = Math.min(
          3,
          Math.max(
            0,
            Math.floor(index / 3) +
              Number(action.direction === "south") -
              Number(action.direction === "north"),
          ),
        );
        selected = keys[row * 3 + column]!;
      } else if (action.type === "pointer") {
        const hovered =
          action.kind === "leave"
            ? undefined
            : buttons.find(({ rect }) => contains(rect, action.cell))?.key;
        if (hovered !== undefined) {
          selected = hovered;
          if (action.kind === "click") {
            press(hovered);
          }
        } else if (action.kind === "click") {
          const note = notes.find(({ rect }) => contains(rect, action.cell));
          if (note) {
            typeCode(note.digits);
          }
        }
      }
    },
    render(term) {
      const { core, location } = game.state;
      const session = core.interaction;
      buttons = [];
      notes = [];
      if (session?.kind !== "keypad") {
        return;
      }
      const door = location.doors?.[session.cell];
      const lock = door?.codeLock;
      const hero = location.entities[actor];
      if (!lock || !hero) {
        return;
      }
      const look = keypadLook(content, core, location, lock);
      const style = keypadStyles[look];
      const seed = `${core.meta.worldSeed}/${lock.codeKey}`;
      const past = keypadPast(look, seed);
      const place = lockPlace(content, location, session.cell, lock);
      const layout = term.rows >= layouts.tall.height ? layouts.tall : layouts.low;
      const digitStep = Math.min(
        DIGIT_WIDTH + 2,
        Math.max(DIGIT_WIDTH, Math.floor((term.cols - 10) / lock.length)),
      );
      const glassWidth = Math.max(KEYS_WIDTH, digitStep * lock.length);
      const width = glassWidth + 8;
      const leaf = usefulCodes(lock, place);
      const roomForLeaf = term.cols >= width + LEAF.gap + LEAF.width;
      const x = Math.max(
        0,
        Math.floor(
          (term.cols - width - (leaf.length && roomForLeaf ? LEAF.gap + LEAF.width : 0)) / 2,
        ),
      );
      const y = Math.max(0, Math.floor((term.rows - layout.height) / 2));
      const box = { x, y, width, height: layout.height };
      const alarm = blockedFor() > 0;
      const bad = session.status === "error";

      term.tint({ x: 0, y: 0, width: term.cols, height: term.rows }, [
        { color: "background", opacity: 0.5 },
      ]);
      term.tint({ x: x + 2, y: y + 1, width, height: box.height }, [
        { color: "background", opacity: 0.6 },
      ]);
      drawCase(term, box, style, seed, past.age);
      if (style.screws) {
        const ends = [x + 2, x + width - 3];
        const rows = [2 * y + 3, 2 * (y + box.height) - 4];
        rows
          .flatMap((half) => ends.map((at) => ({ at, half })))
          .forEach(({ at, half }, index) => {
            for (let dx = -1; dx <= 1; dx += 1) {
              for (let dy = -1; dy <= 1; dy += 1) {
                const lost = index === past.lostScrew;
                dot(term, at + dx, half + dy, lost ? "padWell" : dy ? style.light : style.dark);
              }
            }
          });
      }
      if (place) {
        const label = ` ${text.t(place).toUpperCase()} `;
        const room = width - 10;
        const shown =
          [...label].length > room ? `${[...label].slice(0, room - 2).join("")}… ` : label;
        const at = x + Math.floor((width - [...shown].length) / 2);
        const plate = { x: at, y: y + layout.plate, width: [...shown].length, height: 1 };
        print(term, at, plate.y, shown, style.print, style.dark);
        // The rust of the case goes on over the plate, under the letters.
        drawRust(
          term,
          box,
          seed,
          Math.round(past.age * 95) / 100,
          (col, row) => !contains(plate, { x: col, y: row }),
          true,
        );
      }

      const glassX = x + 4;
      const glassY = y + layout.glass;
      for (let row = 0; row < 9; row += 1) {
        print(term, glassX, glassY + row, " ".repeat(glassWidth), style.on, style.glass);
      }
      for (let at = glassX; at < glassX + glassWidth; at += 1) {
        dot(term, at, 2 * glassY, style.dark);
        dot(term, at, 2 * (glassY + 9) - 1, style.light, 0.7);
      }
      const on = bad ? "padAlarm" : session.status === "open" ? "padOpen" : style.on;
      const shown =
        session.status === "open"
          ? (core.flags?.[lock.codeKey]?.toString() ?? "")
          : alarm
            ? indicator
              ? "-".repeat(lock.length)
              : ""
            : bad
              ? indicator
                ? refused
                : ""
              : session.entered;
      const firstDigit =
        glassX + Math.floor((glassWidth - digitStep * (lock.length - 1) - DIGIT_WIDTH) / 2);
      for (let index = 0; index < lock.length; index += 1) {
        const waits = !session.status && !alarm && index === session.entered.length;
        drawDigit(
          term,
          firstDigit + index * digitStep,
          glassY + 1,
          shown[index] ?? (waits ? "_" : " "),
          {
            on: waits ? style.light : on,
            off: style.off,
            glass: style.glass,
            weak: index === past.weak,
          },
        );
      }

      const lamp = (at: number, color: ColorId) => {
        for (let dx = 0; dx < 3; dx += 1) {
          for (let dy = 0; dy < 3; dy += 1) {
            dot(term, at + dx, 2 * (y + layout.lamps) + dy, color);
          }
        }
      };
      lamp(x + 5, indicator === "open" ? "padOpen" : "padLampGreen");
      lamp(x + width - 8, bad && indicator ? "padAlarm" : "padLampRed");
      const limit = (lock.lockout ?? content.keypadLockout)?.failures ?? 0;
      const failures = alarm ? limit : (door.codeFailures ?? 0);
      const middle = x + Math.floor(width / 2);
      for (let index = 0; index < limit; index += 1) {
        term.put(
          middle - limit + 1 + index * 2,
          y + layout.lamps,
          "▪",
          index < failures ? "warn" : style.dark,
          style.body,
        );
      }

      const worn = wornVisibility(effectiveStats(content, hero).attention);
      const code = core.flags?.[lock.codeKey];
      keys.forEach((key, index) => {
        const rect = {
          x: x + Math.floor((width - KEYS_WIDTH) / 2) + (index % 3) * KEY.step,
          y: y + layout.keys + Math.floor(index / 3) * layout.keyStep,
          width: KEY.width,
          height: KEY.height,
        };
        const used = typeof code === "string" && typeof key === "number";
        drawKey(term, rect, key, {
          style,
          seed: hashString(`${seed}/${key}`),
          torn: typeof key === "number" && past.torn.has(key),
          worn: used && code.includes(String(key)) ? worn : 0,
          held: held === key,
          selected: selected === key,
        });
        buttons.push({ key, rect });
      });

      if (past.tape) {
        for (let step = 0; step < 12; step += 1) {
          for (let wide = 0; wide < 3; wide += 1) {
            const half = 2 * glassY - 2 + Math.floor(step * 0.7) + wide;
            const at = glassX + glassWidth - 8 + step;
            dot(term, at, half, "padTape", 0.82 + 0.18 * grain(9, step, wide));
          }
        }
      }
      if (past.wire !== undefined) {
        drawWire(term, x + width, 2 * (y + past.wire), box.height + 6, style.wire);
      }
      if (leaf.length && roomForLeaf) {
        drawLeaf(term, { x: x + width + LEAF.gap, y: y + 2 }, box.height - 4, leaf);
      }
      if (alarm && indicator) {
        drawAlarm(term, box);
      }
    },
  };

  /** The code of this lock if it is known for sure, otherwise all that may fit some lock here. */
  function usefulCodes(lock: CodeLock, place: string | undefined): NotedCode[] {
    const { core, location } = game.state;
    const codes = notedCodes(core);
    const own = codes.find(({ key, place: known }) => key === lock.codeKey && known);
    if (own) {
      return [{ ...own, ...(place && { place }) }];
    }
    return codes.filter((code) => code.location === location.id && !code.place);
  }

  function drawLeaf(
    term: Terminal,
    { x, y }: { x: number; y: number },
    maximum: number,
    codes: readonly NotedCode[],
  ): void {
    const entries = codes.map((code) => ({
      ...code,
      lines: code.place
        ? wrapText(text.t(code.place).toLowerCase(), LEAF.width - LEAF.place - 2).slice(0, 2)
        : [UNKNOWN_PLACE],
    }));
    const step = entries.length * 3 + 3 > maximum ? 2 : 3;
    // When the leaf is full, the latest codes stay on it.
    const shown = entries.slice(-Math.max(1, Math.floor((maximum - 3) / step)));
    const height = 3 + shown.length * step;
    drawSheet(term, { x, y, width: LEAF.width, height }, 47, { torn: true });
    shown.forEach(({ digits, place, spent, lines }, index) => {
      const row = y + 2 + index * step;
      const ink = spent === "opened" ? "bookFaded" : "bookInk";
      const spaced = [...digits].join(" ");
      const placeX = x + Math.max(LEAF.place, spaced.length + 5);
      writeByHand(term, x + 3, row, spaced, ink);
      lines.forEach((line, at) =>
        writeByHand(term, placeX, row + at, line, place ? ink : "bookRed"),
      );
      if (spent) {
        const pen = spent === "broken" ? "bookRed" : "bookInk";
        term.strike(x + 2, row, Math.round((spaced.length + 2) * struck), pen);
        lines.forEach((line, at) =>
          term.strike(placeX, row + at, Math.round([...line].length * struck), pen),
        );
      }
      notes.push({
        digits,
        rect: { x: x + 1, y: row, width: LEAF.width - 2, height: lines.length },
      });
    });
  }
}

type Style = (typeof keypadStyles)[keyof typeof keypadStyles];

function drawCase(term: Terminal, box: Rect, style: Style, seed: string, age: number): void {
  const { x, y, width, height } = box;
  const right = x + width - 1;
  const bottom = y + height - 1;
  for (let row = y; row <= bottom; row += 1) {
    for (let col = x; col <= right; col += 1) {
      const corner = (col === x || col === right) && (row === y || row === bottom);
      if (corner) {
        // Half of the cell still shows the world: the corners are round.
        dot(term, col, 2 * row + (row === y ? 1 : 0), style.body);
      } else {
        term.put(col, row, " ", style.print, style.body);
      }
    }
  }
  drawSheetEdges(term, { ...box, x: x + 1, width: width - 2 }, style);
  drawRust(
    term,
    box,
    seed,
    Math.round(age * 95) / 100,
    (col, row) => (col === x || col === right) && (row === y || row === bottom),
  );
}

interface KeyState {
  readonly style: Style;
  readonly seed: number;
  readonly torn: boolean;
  readonly worn: number;
  readonly held: boolean;
  readonly selected: boolean;
}

function drawKey(
  term: Terminal,
  { x, y, width, height }: Rect,
  key: Key,
  { style, seed, torn, worn, held, selected }: KeyState,
): void {
  const halves = 2 * height;
  for (let row = 0; row < height; row += 1) {
    print(term, x, y + row, " ".repeat(width), style.print, torn ? "padWell" : style.key);
  }
  if (!torn) {
    const label = key === "clear" ? "⌫" : key === "submit" ? "↵" : String(key);
    const middle = x + Math.floor(width / 2);
    term.put(middle, y + 1, label, style.print, style.key, 1 - 0.45 * worn);
  }
  for (let half = 0; half < halves; half += 1) {
    for (let col = 0; col < width; col += 1) {
      const speck = grain(seed, col, half);
      const layer = (color: ColorId, opacity: number) =>
        term.tint({ x: x + col, y: y + Math.floor(half / 2), width: 1, height: 1 }, [
          { color, opacity, backgroundOnly: true, quarters: half % 2 === 0 ? UPPER : LOWER },
        ]);
      if (torn) {
        // The cap is gone: a dark well with the contact in the middle.
        if (half >= 2 && half <= 3 && col >= 4 && col <= 5) {
          layer(held ? style.on : "padContact", 1);
        } else if (half === 0 || col === 0 || col === width - 1) {
          layer(style.dark, 1);
        } else {
          layer("background", Math.round(speck * 10) / 20);
        }
        continue;
      }
      if (half === 0 || half === halves - 1) {
        layer((half === 0) !== held ? style.keyLight : style.keyDark, 1);
        continue;
      }
      if (speck > 0.5) {
        layer(style.keyDark, Math.round((speck - 0.5) * 20) / 50);
      }
      const dx = (col - width / 2 + 0.5) / width;
      const dy = (half - height + 0.5) / halves;
      const away = Math.sqrt(dx * dx + dy * dy);
      if (worn > 0 && away < 0.36 && grain(seed + 5, col, half) > away * 1.6) {
        layer(style.keyLight, 0.6 * worn);
      }
    }
  }
  if (selected) {
    for (let row = 0; row < height; row += 1) {
      term.put(x - 1, y + row, "▐", style.on, style.body);
      if (x + width < term.cols) {
        term.put(x + width, y + row, "▌", style.on, style.body);
      }
    }
  }
}

/** A repair of many years: the wire leaves the case and comes back lower. */
function drawWire(term: Terminal, x: number, from: number, length: number, color: ColorId): void {
  const bends = [1, 1, 2, 2, 2, 2, 1, 1, 1, 0, 0, 1];
  for (let step = 0; step < length; step += 1) {
    const at = x + bends[Math.floor(step / 3) % bends.length]!;
    if (at < term.cols) {
      dot(term, at, from + step, color, step % 11 === 5 ? 0.55 : 1);
    }
  }
  for (const half of [from, from + length - 1]) {
    for (let at = x - 2; at <= x + 1; at += 1) {
      if (at < term.cols) {
        dot(term, at, half, color);
      }
    }
  }
}

/** The alarm lights everything around the panel. */
function drawAlarm(term: Terminal, { x, y, width, height }: Rect): void {
  for (let row = 0; row < term.rows; row += 1) {
    for (let col = 0; col < term.cols; col += 1) {
      const outside = Math.max(
        x - col,
        col - (x + width - 1),
        (y - row) * 2,
        (row - (y + height - 1)) * 2,
        0,
      );
      const opacity = outside ? 0.34 / (1 + outside / 4) : 0.1;
      term.tint({ x: col, y: row, width: 1, height: 1 }, [
        { color: "danger", opacity: Math.round(opacity * 50) / 50 },
      ]);
    }
  }
}
