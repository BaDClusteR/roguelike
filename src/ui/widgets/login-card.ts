import { heads } from "../../content/looks/faces";
import type { Translator } from "../../i18n";
import type { Face } from "../../sim/templates";
import { HalfCells, clamp01 } from "../half-cells";
import { faceTones } from "../portraits";
import type { ColorId, Terminal } from "../terminal";
import { coldLightTheme } from "../theme";
import type { Rect } from "./box";
import { fill } from "./box";
import { print, printRight } from "./text";

/** Whose terminal it is; without an owner the screen shows a lock instead of a face. */
export interface LoginOwner {
  readonly surname: string;
  readonly name: string;
  readonly job: string;
  readonly face: Face;
}

export interface LoginState {
  readonly mode: "wait" | "bad" | "good" | "locked";
  readonly typed: number;
  /** How far the answer of the screen has gone, from 0 to 1. */
  readonly progress: number;
  readonly cursor: boolean;
  readonly tries: number;
  readonly secondsLeft: number;
  /** The part of the blocking that is still ahead. */
  readonly blocked: number;
}

const FIELD = { width: 40, height: 3 };
const CARD = { width: 62, height: 10 };
const FACE_WIDTH = 16;
const SHAKE = [-1, 1, -1, 1, 0] as const;
const LOCK = [
  ".....####.....",
  "....##..##....",
  "....#....#....",
  "....#....#....",
  "..##########..",
  "..##########..",
  "..####..####..",
  "..####..####..",
  "..##########..",
  "..##########..",
];

/** How light a color looks in the only color of the tube. */
function brightness(color: ColorId): number {
  const value = Number.parseInt(coldLightTheme[color].slice(1, 7), 16);
  return (0.3 * (value >> 16) + 0.59 * ((value >> 8) & 255) + 0.11 * (value & 255)) / 255;
}

function drawFace(term: Terminal, x: number, y: number, face: Face, power: number): void {
  const rows = heads[face.head];
  const tones = faceTones(face);
  const cells = new HalfCells(FACE_WIDTH, rows.length);
  rows.forEach((row, line) =>
    [...row].forEach((letter, column) => {
      const tone = tones[letter];
      const light = tone ? 0.1 + brightness(tone) ** 1.6 * power * 1.25 : 0.06;
      for (let dot = 0; dot < 4; dot += 1) {
        // Every other line of the tube is a little darker.
        const scan = dot > 1 ? 0.84 : 1;
        cells.dot(column * 2 + (dot % 2), line * 2 + (dot >> 1), "techBg");
        cells.dot(column * 2 + (dot % 2), line * 2 + (dot >> 1), "tech", clamp01(light * scan));
      }
    }),
  );
  cells.draw(term, x, y);
}

function drawLock(term: Terminal, x: number, y: number, mode: LoginState["mode"]): void {
  const cells = new HalfCells(LOCK[0]!.length, LOCK.length / 2);
  LOCK.forEach((row, line) =>
    [...row].forEach((letter, column) => {
      cells.dot(column, line, "techBg");
      // An open shackle moves aside.
      const shackle = mode === "good" && line < 4;
      if ((shackle ? row[column - 5] : letter) === "#") {
        cells.dot(column, line, mode === "locked" ? "terminalError" : "tech", line < 4 ? 0.7 : 0.9);
      }
    }),
  );
  cells.draw(term, x, y);
}

/** The terminal before it lets anybody in. All its answers appear in the field itself. */
export function drawLogin(
  term: Terminal,
  text: Translator,
  area: Rect,
  title: string,
  owner: LoginOwner | undefined,
  state: LoginState,
): void {
  const { mode, progress } = state;
  const locked = mode === "locked";
  const wide = owner && area.width >= CARD.width;
  const width = wide ? CARD.width : FIELD.width;
  const x = area.x + Math.max(0, Math.floor((area.width - width) / 2));
  const top = area.y + Math.max(0, Math.floor((area.height - CARD.height) / 2));
  const left = wide ? x + CARD.width - FIELD.width : x;
  if (owner) {
    if (wide) {
      drawFace(term, x, top, owner.face, locked ? 0.25 : mode === "good" ? 1.1 : 0.72);
    }
    print(term, left, top, owner.surname, locked ? "tech" : "hero", "techBg", FIELD.width);
    print(term, left, top + 1, owner.name, "tech", "techBg", FIELD.width);
    dim(left, top + 2, owner.job);
  } else {
    drawLock(term, left + Math.floor((FIELD.width - LOCK[0]!.length) / 2), top - 2, mode);
    const length = [...title].length;
    print(
      term,
      left + Math.max(0, Math.floor((FIELD.width - length) / 2)),
      top + 4,
      title,
      "tech",
      "techBg",
      FIELD.width,
    );
  }

  const shift = mode === "bad" ? (SHAKE[Math.floor(progress * SHAKE.length)] ?? 0) : 0;
  const field = { x: left + shift, y: top + (owner ? 5 : 6), ...FIELD };
  const back: ColorId = mode === "bad" || locked ? "terminalDialog" : "techBg";
  fill(term, field, back);
  if (back === "techBg") {
    term.tint(field, [{ color: "tech", opacity: 0.12, backgroundOnly: true }]);
  }
  const row = field.y + 1;
  const room = FIELD.width - 6;
  if (locked) {
    print(term, field.x + 2, row, text.t("ui.login.closed"), "terminalError", back);
    const left = text.t("ui.login.left", { seconds: state.secondsLeft });
    printRight(term, field.x + FIELD.width - 3, row, left, "terminalError", back);
    sweep(state.blocked, "terminalError");
  } else {
    const dots = "●".repeat(Math.min(room, state.typed));
    print(term, field.x + 2, row, dots, mode === "bad" ? "terminalError" : "hero", back);
    if (mode === "good") {
      sweep(progress * 2, "tech");
    } else if (mode === "wait") {
      const at = field.x + 2 + [...dots].length;
      if (state.cursor) {
        term.put(at, row, "█", "tech", back);
      }
      if (!dots) {
        [...text.t("ui.login.password")].forEach((ch, index) =>
          term.put(at + 2 + index, row, ch, "tech", back, 0.5),
        );
      }
    }
  }

  const message = locked
    ? text.t("ui.login.noticed")
    : mode === "good"
      ? owner
        ? text.t("ui.login.hello", { name: owner.name })
        : text.t("ui.login.open")
      : mode === "bad"
        ? text.t("command.wrongPassword")
        : state.tries
          ? text.t("ui.login.tries", { count: state.tries })
          : "";
  const at = owner ? left : left + Math.floor((FIELD.width - [...message].length) / 2);
  const line = field.y + FIELD.height + 1;
  if (mode === "wait") {
    dim(at, line, message);
  } else {
    print(term, at, line, message, mode === "good" ? "hero" : "terminalError", "techBg");
  }

  function dim(x: number, y: number, value: string): void {
    [...value]
      .slice(0, FIELD.width)
      .forEach((ch, index) => term.put(x + index, y, ch, "tech", "techBg", 0.6));
  }

  /** A thin line under the field, as long as the part says. */
  function sweep(part: number, color: ColorId): void {
    const length = Math.round(FIELD.width * clamp01(part));
    for (let column = 0; column < length; column += 1) {
      term.put(left + column, field.y + FIELD.height, "▔", color, "techBg");
    }
  }
}
