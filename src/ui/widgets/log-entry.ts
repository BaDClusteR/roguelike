import type { Translator } from "../../i18n";
import type { LogEntry } from "../../sim/events/log";
import type { LogKind } from "../../sim/events/log-kind";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "./box";
import { drawTextParts, print } from "./text";

interface Mark {
  readonly sign: string;
  readonly tone: ColorId;
  /** The color of the words in the journal, where nothing fades with age. */
  readonly words: ColorId;
}

const marks: Readonly<Record<LogKind | "plain", Mark>> = {
  plain: { sign: "·", tone: "dim", words: "dim" },
  find: { sign: "◆", tone: "action", words: "text" },
  hurt: { sign: "♥", tone: "danger", words: "terminalError" },
  dodge: { sign: "♡", tone: "dim", words: "dim" },
  hit: { sign: "×", tone: "hostile", words: "text" },
  miss: { sign: "×", tone: "faint", words: "dim" },
  good: { sign: "+", tone: "ok", words: "text" },
  quest: { sign: "!", tone: "action", words: "action" },
  psi: { sign: "○", tone: "psi", words: "psi" },
  alert: { sign: "▲", tone: "warn", words: "warn" },
  word: { sign: "—", tone: "neutral", words: "neutral" },
};

export function logMark({ kind }: LogEntry): Mark {
  return marks[kind ?? "plain"];
}

export interface LogLine {
  readonly entry: LogEntry;
  readonly count: number;
}

/** Whether the same message several times in a row takes one line. Switched off for a trial. */
export const FOLD_REPEATS = false;

/** The same message several times in a row takes one line with a counter. */
export function foldLog(entries: readonly LogEntry[], fold = FOLD_REPEATS): LogLine[] {
  const lines: { entry: LogEntry; count: number }[] = [];
  for (const entry of entries) {
    const last = lines.at(-1);
    if (
      fold &&
      last &&
      last.entry.key === entry.key &&
      last.entry.kind === entry.kind &&
      last.entry.place === entry.place &&
      JSON.stringify(last.entry.params) === JSON.stringify(entry.params)
    ) {
      last.entry = entry;
      last.count += 1;
    } else {
      lines.push({ entry, count: 1 });
    }
  }
  return lines;
}

/** Messages of this turn are bright, the older they are the quieter. */
export type LogAge = 0 | 1 | 2;
const ageTone: readonly ColorId[] = ["text", "dim", "faint"];
const barOpacity = [1, 0.6, 0.3];

/** A message of the panel over the map: a bar and a sign in the color of its kind, then words. */
export function drawMessage(
  term: Terminal,
  { x, y, width }: Pick<Rect, "x" | "y" | "width">,
  text: Translator,
  { entry, count }: LogLine,
  age: LogAge,
  bg: ColorId,
  flash = 0,
): void {
  const { sign, tone } = logMark(entry);
  term.put(x, y, "▌", tone, bg, barOpacity[age]);
  term.put(x + 1, y, sign, tone, bg, age ? 0.55 : 1);
  const repeats = count > 1 ? ` ×${count}` : "";
  const room = width - 3 - repeats.length;
  const end = drawLogEntry(term, x + 3, y, room, text, entry, ageTone[age]!, bg);
  print(term, end, y, repeats, age ? "dim" : "hero", bg);
  if (flash > 0) {
    term.tint({ x, y, width, height: 1 }, [
      { color: tone, opacity: 0.35 * flash, backgroundOnly: true },
    ]);
  }
}

export function drawLogEntry(
  term: Terminal,
  x: number,
  y: number,
  width: number,
  text: Translator,
  entry: LogEntry,
  color: ColorId,
  bg?: ColorId,
): number {
  return drawTextParts(term, x, y, width, text.parts(entry.key, entry.params), color, bg);
}
