import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import { hackPrograms } from "../../sim/security/rules";
import type { ContentRegistry } from "../../sim/templates";
import { terminalAt } from "../../sim/terminal/terminal";
import { contains, frame } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { print, printRight } from "../widgets/text";
import type { ColorId } from "../terminal";
import type { Screen } from "./screen-stack";
import { drawTerminalKeys } from "../widgets/terminal-keys";

export function createHackScreen(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  execute: (command: Command) => ReturnType<Game["execute"]>,
  schedule?: (ms: number, finish: () => void) => () => void,
): Screen {
  let status: string | undefined;
  let selected = 0;
  let focus: "guess" | "programs" = "guess";
  let earlier = 0;
  let historyPage = 1;
  let programArea: Rect | undefined;
  let programStart = 0;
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

  function send(command: Command): void {
    const result = execute(command);
    status = result.ok ? undefined : (result.messageKey ?? result.reason);
    if (result.ok && command.type === "hackGuess") {
      earlier = 0;
      if (data()?.session.outcome === "success") {
        cancelSuccess = schedule?.(650, () =>
          send({ type: "endInteraction", actor: command.actor }),
        );
      }
    }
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
      const { actor, session, programs } = current;
      if (action.type === "cancel" || (session.outcome && action.type === "confirm")) {
        send({ type: "endInteraction", actor });
      } else if (action.type === "scrollText") {
        earlier = Math.max(
          0,
          Math.min(session.attempts.length - historyPage, earlier - action.delta * historyPage),
        );
      } else if (session.outcome) {
        return;
      } else if (action.type === "switchPanel" && programs.length) {
        focus = focus === "guess" ? "programs" : "guess";
      } else if (action.type === "text") {
        focus = "guess";
        send({ type: "hackEdit", actor, symbol: action.text.toUpperCase() });
      } else if (action.type === "editText" && action.key === "backspace") {
        focus = "guess";
        send({ type: "hackEdit", actor });
      } else if (action.type === "move" && focus === "programs") {
        const delta = action.direction === "north" ? -1 : action.direction === "south" ? 1 : 0;
        selected = programs.length ? (selected + delta + programs.length) % programs.length : 0;
      } else if (action.type === "confirm") {
        if (focus === "guess") {
          send({ type: "hackGuess", actor, guess: session.entered });
        } else if (programs[selected]) {
          send({ type: "hackUseProgram", actor, program: programs[selected]!.id });
        }
      } else if (
        action.type === "pointer" &&
        action.kind === "click" &&
        programArea &&
        contains(programArea, action.cell)
      ) {
        const index = programStart + action.cell.y - programArea.y;
        if (programs[index]) {
          focus = "programs";
          selected = index;
          send({ type: "hackUseProgram", actor, program: programs[index]!.id });
        }
      }
    },
    render(term) {
      const current = data();
      if (!current) {
        return;
      }
      const { session, device, profile, programs } = current;
      const { cols, rows } = term;
      const put = (
        x: number,
        y: number,
        value: string,
        color: ColorId = "tech",
        bg: ColorId = "techBg",
        width = cols - x - 1,
      ) => print(term, x, y, value, color, bg, width);
      for (let y = 0; y < rows; y += 1) {
        put(0, y, " ".repeat(cols), "tech", "techBg", cols);
      }
      frame(term, { x: 0, y: 0, width: cols, height: rows }, "techDim", "techBg");
      const subtitle = text.t("ui.hack.attempts", { count: session.attemptsLeft });
      put(
        2,
        0,
        ` ${text.t("ui.hack.title")} · ${text.t(device.nameKey)} `,
        "tech",
        "techBg",
        cols - subtitle.length - 7,
      );
      printRight(term, cols - 3, 0, ` ${subtitle} `, "tech", "techBg");
      const right = Math.floor(cols * 0.56);
      const footer = rows - 4;
      for (let y = 1; y < footer; y += 1) {
        put(right - 2, y, "│", "techDim");
      }
      put(2, 2, text.t("ui.hack.history"), focus === "guess" ? "tech" : "techDim");
      put(right, 2, text.t("ui.hack.programs"), focus === "programs" ? "tech" : "techDim");
      historyPage = Math.max(1, footer - 7);
      const end = session.attempts.length - earlier;
      const start = Math.max(0, end - historyPage);
      session.attempts
        .slice(start, end)
        .forEach(({ guess, exact, misplaced }, index) =>
          put(
            2,
            4 + index,
            text.t("ui.hack.score", { guess, exact, misplaced }),
            "tech",
            "techBg",
            right - 5,
          ),
        );
      if (session.attempts.length > historyPage) {
        put(
          2,
          footer - 3,
          text.t("ui.hack.pages", { first: start + 1, last: end, total: session.attempts.length }),
          "techDim",
        );
      }
      const programWidth = cols - right - 2;
      programArea = {
        x: right,
        y: 4,
        width: programWidth,
        height: Math.min(footer - 6, programs.length),
      };
      selected = Math.max(0, Math.min(programs.length - 1, selected));
      programStart = Math.min(selected, Math.max(programStart, selected - programArea.height + 1));
      if (!programs.length) {
        put(right, 4, text.t("ui.hack.noPrograms"), "techDim");
      }
      programs.slice(programStart, programStart + programArea.height).forEach((program, index) => {
        const remaining = program.uses - (session.used?.[program.id] ?? 0);
        const selectedProgram = focus === "programs" && selected === programStart + index;
        put(
          right,
          4 + index,
          `${text.t(program.nameKey)} · ${remaining}/${program.uses}`.padEnd(programWidth),
          selectedProgram ? "techBg" : remaining ? "tech" : "techDim",
          selectedProgram ? "tech" : "techBg",
          programWidth,
        );
      });
      const alphabet = [...profile.alphabet]
        .filter((symbol) => !session.excluded?.includes(symbol))
        .join("");
      put(2, footer - 2, text.t("ui.hack.alphabet", { alphabet }));
      const revealed = Array.from(
        { length: profile.length },
        (_, index) => session.revealed?.[index] ?? "·",
      ).join(" ");
      put(right, footer - 3, text.t("ui.hack.revealed", { revealed }), "techDim");
      put(
        2,
        footer - 1,
        `⟦ ${[...session.entered.padEnd(profile.length, "·")].join(" ")} ⟧`,
        "keypadSegment",
      );
      put(1, footer, "─".repeat(cols - 2), "techDim");
      const feedback = session.outcome ? `ui.hack.${session.outcome}` : (status ?? "ui.hack.ready");
      put(2, footer + 1, text.t(feedback), session.outcome === "failed" ? "terminalError" : "tech");
      drawTerminalKeys(term, footer + 2, [
        ["Enter", text.t(session.outcome ? "ui.terminal.keyBack" : "ui.terminal.keyPassword")],
        ...(!session.outcome && programs.length
          ? [["Tab", text.t("ui.hack.keyPrograms")] as const]
          : []),
        ["Esc", text.t("ui.terminal.keyBack")],
      ]);
    },
  };
}
