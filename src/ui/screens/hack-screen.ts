import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import {
  DIAL_STEPS,
  DUMP_LETTERS,
  DUMP_ROWS,
  DUMP_WIDTH,
  LONGEST_WORD,
  shownText,
} from "../../sim/security/dump";
import { hackPrograms } from "../../sim/security/rules";
import type { ContentRegistry } from "../../sim/templates";
import { terminalAt } from "../../sim/terminal/terminal";
import { cyrillicLetter } from "../input/cyrillic";
import type { ColorId } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill, frame } from "../widgets/box";
import { drawTerminalKeys } from "../widgets/terminal-keys";
import { print, printRight, wrapText } from "../widgets/text";
import type { Screen } from "./screen-stack";

const WIDTH = 80;
const HEIGHT = 25;
const DUMP_X = 8;
const BLOCK_STEP = 6;
const PANEL_X = 56;
const PANEL_WIDTH = 22;
const MUTED = 0.55;

interface Mark {
  readonly block: number;
  readonly from: number;
  readonly to?: number;
}

/** Three turned blocks of memory: the words come out when the shift is right. */
export function createHackScreen(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  execute: (command: Command) => ReturnType<Game["execute"]>,
  schedule?: (ms: number, finish: () => void) => () => void,
): Screen {
  let cursor = 0;
  let typed = "";
  let mark: Mark | undefined;
  let note: { readonly value: string; readonly tone: ColorId } | undefined;
  let zones: { readonly area: Rect; readonly act: () => void }[] = [];
  let cancelSuccess: (() => void) | undefined;

  function data() {
    const state = game.state;
    const { core, location } = state;
    const session = core.interaction;
    if (session?.kind !== "hack") {
      return;
    }
    const device = terminalAt(content, location.entities[session.entityId]);
    const profile = device?.protection && content.hackLevels?.[device.protection.level];
    if (device && profile) {
      const programs = hackPrograms({ content, state, subject: location.entities[core.playerId] });
      return { actor: core.playerId, session, device, profile, programs };
    }
  }

  function say(value: string, tone: ColorId = "tech"): void {
    note = { value, tone };
  }

  function send(command: Command): boolean {
    const result = execute(command);
    if (!result.ok) {
      say(text.t(result.messageKey ?? result.reason), "terminalError");
    } else {
      note = undefined;
    }
    return result.ok;
  }

  function leave(): void {
    send({ type: "endInteraction", actor: game.state.core.playerId });
  }

  function turn(block: number, delta: -1 | 1): void {
    cursor = block;
    mark = undefined;
    send({ type: "hackTurn", actor: game.state.core.playerId, block, delta });
  }

  function snapshot(): void {
    if (send({ type: "hackShot", actor: game.state.core.playerId })) {
      say(text.t("ui.hack.freshShot"));
    }
  }

  function runProgram(index: number): void {
    const current = data();
    const program = current?.programs[index];
    if (!current || !program) {
      return;
    }
    const { actor } = current;
    if (send({ type: "hackUseProgram", actor, program: program.id, block: cursor })) {
      const warm = data()?.session.warm;
      if (program.effect === "warm" && warm !== undefined) {
        cursor = warm;
      }
      say(text.t(`ui.hack.ran.${program.effect}`, { block: cursor + 1 }));
    }
  }

  function guess(): void {
    const current = data();
    if (!current) {
      return;
    }
    const { actor, session } = current;
    const word = typed;
    if (word.length !== session.secret.length) {
      const params = { count: session.secret.length, typed: word.length };
      say(text.t("ui.hack.length", params), "terminalError");
      return;
    }
    if (!send({ type: "hackGuess", actor, guess: word })) {
      return;
    }
    const outcome = data()?.session.outcome;
    if (outcome === "success") {
      cancelSuccess = schedule?.(900, leave);
      return;
    }
    typed = "";
    mark = undefined;
    const real = session.blocks.some(({ words }) => words.some((entry) => entry.word === word));
    say(text.t(real ? "ui.hack.otherWord" : "ui.hack.wrongWord"), "terminalError");
  }

  /** The first click marks a letter, the second one in the same row takes all between them. */
  function touch(block: number, at: number): void {
    const own = data()?.session.blocks[block];
    if (!own) {
      return;
    }
    cursor = block;
    const row = Math.floor(at / DUMP_WIDTH);
    const second =
      mark?.block === block && mark.to === undefined && Math.floor(mark.from / DUMP_WIDTH) === row;
    mark =
      second && mark
        ? { block, from: Math.min(mark.from, at), to: Math.max(mark.from, at) }
        : { block, from: at };
    typed = [...shownText(own)]
      .slice(mark.from, (mark.to ?? mark.from) + 1)
      .filter((ch) => DUMP_LETTERS.includes(ch))
      .join("")
      .slice(0, LONGEST_WORD);
  }

  return {
    acceptsText: true,
    acceptsTab: true,
    crt: true,
    onExit() {
      cancelSuccess?.();
    },
    onAction(action) {
      const current = data();
      if (!current) {
        return;
      }
      const { session } = current;
      const count = session.blocks.length;
      if (action.type === "cancel" || (session.outcome && action.type === "confirm")) {
        leave();
      } else if (session.outcome) {
        return;
      } else if (action.type === "text") {
        if (action.text === " ") {
          snapshot();
        } else if (/^[1-9]$/u.test(action.text)) {
          runProgram(Number(action.text) - 1);
        } else {
          const letter = cyrillicLetter(action);
          if (letter && typed.length < LONGEST_WORD) {
            mark = undefined;
            typed += letter;
          }
        }
      } else if (action.type === "editText" && action.key === "backspace") {
        mark = undefined;
        typed = typed.slice(0, -1);
      } else if (action.type === "move") {
        if (action.direction === "west" || action.direction === "east") {
          turn(cursor, action.direction === "west" ? -1 : 1);
        } else if (action.direction === "north" || action.direction === "south") {
          cursor = (cursor + (action.direction === "north" ? count - 1 : 1)) % count;
        }
      } else if (action.type === "switchPanel") {
        cursor = (cursor + (action.back ? count - 1 : 1)) % count;
      } else if (action.type === "confirm") {
        guess();
      } else if (action.type === "pointer" && action.kind === "click") {
        const { cell } = action;
        zones.find(({ area }) => contains(area, cell))?.act();
      }
    },
    render(term) {
      zones = [];
      const current = data();
      if (!current) {
        return;
      }
      const { session, device, profile, programs } = current;
      const { cols, rows } = term;
      fill(term, { x: 0, y: 0, width: cols, height: rows }, "techBg");
      frame(term, { x: 0, y: 0, width: cols, height: rows }, "techDim", "techBg");
      if (cols < WIDTH || rows < HEIGHT) {
        return;
      }
      const ox = Math.floor((cols - WIDTH) / 2);
      const oy = Math.floor((rows - HEIGHT) / 2);
      const put = (
        x: number,
        y: number,
        value: string,
        color: ColorId = "tech",
        opacity = 1,
        bg: ColorId = "techBg",
      ) =>
        [...value].forEach((ch, index) => term.put(ox + x + index, oy + y, ch, color, bg, opacity));
      const right = (y: number, value: string, color: ColorId = "tech", opacity = 1) =>
        put(PANEL_X + PANEL_WIDTH - [...value].length, y, value, color, opacity);
      const zone = (x: number, y: number, width: number, height: number, act: () => void) =>
        zones.push({ area: { x: ox + x, y: oy + y, width, height }, act });

      print(
        term,
        2,
        0,
        ` ${text.t("ui.hack.title")} · ${text.t("ui.hack.dump")} `,
        "tech",
        "techBg",
      );
      printRight(term, cols - 3, 0, ` ${text.t(device.nameKey)} `, "techDim", "techBg");
      for (let y = 1; y < 20; y += 1) {
        put(PANEL_X - 2, y, "│", "techDim");
      }

      session.blocks.forEach((block, index) => {
        const y = 2 + index * BLOCK_STEP;
        const here = index === cursor && !session.outcome;
        const label = `${here ? "›" : " "} ${text.t("ui.hack.block", { number: index + 1 })}`;
        put(3, y, label, here ? "hero" : "tech", here ? 1 : MUTED);
        if (session.warm === index) {
          put(14, y, text.t("ui.hack.warm"), "warn");
        }
        put(24, y, text.t("ui.hack.shift"), "tech", MUTED);
        put(30, y, "◄", here ? "warn" : "techDim");
        for (let dial = 0; dial < DIAL_STEPS; dial += 1) {
          const on = dial === block.dial;
          put(32 + dial * 2, y, "■", on ? (here ? "hero" : "tech") : "techDim");
        }
        put(48, y, "►", here ? "warn" : "techDim");
        zone(29, y, 3, 1, () => turn(index, -1));
        zone(47, y, 3, 1, () => turn(index, 1));
        const seen = shownText(block);
        const dead = new Set(block.dead);
        for (let row = 0; row < DUMP_ROWS; row += 1) {
          const start = row * DUMP_WIDTH;
          const address = (0x3f00 + index * 0x200 + start).toString(16).toUpperCase();
          put(3, y + 1 + row, address, "tech", 0.3);
          const line = seen.slice(start, start + DUMP_WIDTH);
          const answer = session.outcome ? line.indexOf(session.secret) : -1;
          const found = answer >= 0 ? answer : typed.length > 2 ? line.indexOf(typed) : -1;
          const length = answer >= 0 ? session.secret.length : typed.length;
          [...line].forEach((ch, column) => {
            const at = start + column;
            const chosen = mark?.block === index && at >= mark.from && at <= (mark.to ?? mark.from);
            const lit = chosen || (found >= 0 && column >= found && column < found + length);
            const opacity = dead.has(at) ? 0.22 : here ? 0.95 : 0.62;
            if (lit) {
              put(DUMP_X + column, y + 1 + row, ch, "techBg", 1, answer >= 0 ? "hero" : "warn");
            } else {
              put(DUMP_X + column, y + 1 + row, ch, "tech", opacity);
            }
          });
        }
        zones.push({
          area: { x: ox + DUMP_X, y: oy + y + 1, width: DUMP_WIDTH, height: DUMP_ROWS },
          act: () => {},
        });
        for (let at = 0; at < DUMP_WIDTH * DUMP_ROWS; at += 1) {
          const x = DUMP_X + (at % DUMP_WIDTH);
          zones.unshift({
            area: { x: ox + x, y: oy + y + 1 + Math.floor(at / DUMP_WIDTH), width: 1, height: 1 },
            act: () => touch(index, at),
          });
        }
      });

      const part = session.alarm / session.limit;
      put(PANEL_X, 2, text.t("ui.hack.alarm"), "tech", MUTED);
      right(2, `${session.alarm}/${session.limit}`, part > 0.6 ? "terminalError" : "tech");
      for (let column = 0; column < PANEL_WIDTH; column += 1) {
        const place = (column + 0.5) / PANEL_WIDTH;
        const tone = place > 0.75 ? "hostile" : place > 0.45 ? "warn" : "ok";
        put(PANEL_X + column, 3, "▌", tone, place <= part ? 1 : 0.18);
      }
      put(PANEL_X, 5, text.t("ui.hack.programs"), "tech", MUTED);
      if (!programs.length) {
        put(PANEL_X, 6, text.t("ui.hack.noPrograms"), "tech", MUTED);
      }
      programs.slice(0, 3).forEach((program, index) => {
        const y = 6 + index * 3;
        const left = program.uses - (session.used?.[program.id] ?? 0);
        put(PANEL_X, y, ` ${index + 1} `, "techBg", 1, left ? "tech" : "techDim");
        put(PANEL_X + 4, y, text.t(program.nameKey), left ? "hero" : "techDim");
        right(y, `×${left}`, left ? "tech" : "techDim");
        put(PANEL_X, y + 1, text.t(`ui.hack.about.${program.effect}`), "tech", left ? MUTED : 0.25);
        zone(PANEL_X, y, PANEL_WIDTH, 2, () => runProgram(index));
      });

      const size = session.secret.length;
      put(PANEL_X, 15, text.t("ui.hack.password"), "tech", MUTED);
      right(15, text.t("ui.hack.letters", { count: size }));
      const word = session.outcome === "success" ? session.secret : typed;
      for (let index = 0; index < Math.max(size, word.length); index += 1) {
        const extra = index >= size;
        put(
          PANEL_X + index,
          16,
          word[index] ?? "_",
          extra ? "terminalError" : word[index] ? "hero" : "tech",
          1,
          extra ? "terminalDialog" : "techBg",
        );
      }
      term.tint({ x: ox + PANEL_X, y: oy + 16, width: size, height: 1 }, [
        { color: "tech", opacity: 0.14, backgroundOnly: true },
      ]);
      const button = ` ${text.t("ui.hack.enter")} `;
      const buttonX = PANEL_X + PANEL_WIDTH - button.length;
      put(buttonX, 16, button, "techBg", 1, word.length === size ? "tech" : "techDim");
      zone(buttonX, 16, button.length, 1, guess);
      put(PANEL_X, 17, `«${text.t(session.hintKey)}»`, "warn");
      const { noise } = profile;
      put(
        PANEL_X,
        18,
        text.t("ui.hack.noise", { turn: noise.turn, guess: noise.guess }),
        "tech",
        0.45,
      );
      const shot = ` ${text.t("ui.hack.shot")} `;
      put(PANEL_X, 19, shot, "techBg", 1, "tech");
      put(PANEL_X + shot.length + 1, 19, `+${noise.shot}`, "warn");
      zone(PANEL_X, 19, shot.length, 1, snapshot);

      const line = oy + 20;
      print(term, 1, line, "─".repeat(cols - 2), "techDim", "techBg");
      const feedback = session.outcome
        ? {
            value: text.t(`ui.hack.${session.outcome}`, { word: session.secret }),
            tone: session.outcome === "failed" ? ("terminalError" as const) : ("hero" as const),
          }
        : note;
      const message = feedback ?? { value: text.t("ui.hack.ready"), tone: "techDim" as const };
      wrapText(message.value, WIDTH - 6)
        .slice(0, 1)
        .forEach((value) =>
          put(3, 21, value, feedback ? message.tone : "tech", feedback ? 1 : MUTED),
        );
      const keys: (readonly [string, string])[] = session.outcome
        ? [["Esc", text.t("ui.terminal.keyBack")]]
        : [
            ["←→", text.t("ui.hack.key.shift")],
            ["↑↓", text.t("ui.hack.key.block")],
            [text.t("ui.hack.key.space"), text.t("ui.hack.key.shot")],
            [text.t("ui.hack.key.letters"), text.t("ui.hack.key.word")],
            ["Enter", text.t("ui.hack.key.enter")],
            ["Esc", text.t("ui.terminal.keyBack")],
          ];
      drawTerminalKeys(term, oy + 23, keys, { x: ox + 1, width: WIDTH - 2 });
    },
  };
}
