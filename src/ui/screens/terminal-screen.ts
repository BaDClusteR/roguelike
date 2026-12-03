import type { Translator } from "../../i18n";
import type { TerminalCommand } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import { hackGranted, hackLockedUntil } from "../../sim/security/rules";
import { TICKS_PER_SECOND } from "../../sim/core/time";
import type { ContentRegistry } from "../../sim/templates";
import {
  terminalActionState,
  terminalAccess,
  terminalAt,
  terminalFlag,
  visibleMail,
} from "../../sim/terminal/terminal";
import type { TerminalAction } from "../../sim/terminal/types";
import { formatGameDate } from "../game-time";
import { scriptText } from "../script-text";
import type { ColorId } from "../terminal";
import { contains, frame } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { print, printRight, wrapText } from "../widgets/text";
import type { Screen } from "./screen-stack";

type TerminalInput = TerminalCommand | { type: "endInteraction" | "hackStart"; actor: number };

const digits = (value: number) => String(value).padStart(2, "0");
function mailOrder(date: {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}): number {
  return (((date.year * 12 + date.month) * 31 + date.day) * 24 + date.hour) * 60 + date.minute;
}

export function createTerminalScreen(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  execute: (command: TerminalInput) => ReturnType<Game["execute"]>,
): Screen {
  let panel: "mail" | "body" | "actions" = "mail";
  let mailIndex = 0;
  let actionIndex = 0;
  let bodyOffset = 0;
  let bodyPage = 1;
  let bodyMax = 0;
  let scrollClick: ReturnType<typeof drawScrollbar>;
  let status: string | undefined;
  let confirmation: TerminalAction | undefined;
  let mailArea: Rect | undefined;
  let actionsArea: Rect | undefined;
  let bodyArea: Rect | undefined;
  let mailStart = 0;
  let actionStart = 0;
  let hackArea: Rect | undefined;

  function data() {
    const state = game.state;
    const { core, location } = state;
    const interaction = core.interaction;
    if (interaction?.kind !== "terminal") {
      return;
    }
    const terminal = terminalAt(content, location.entities[interaction.entityId]);
    if (terminal) {
      const context = { content, state, subject: location.entities[core.playerId] };
      const allowed = terminalAccess(interaction.terminalId, terminal, context);
      return {
        terminal,
        id: interaction.terminalId,
        actor: core.playerId,
        context,
        allowed,
        canHack: !!terminal.protection && !hackGranted(interaction.terminalId, context),
        lockTicks: Math.max(0, hackLockedUntil(interaction.terminalId, core) - core.time),
        mail: allowed
          ? [...visibleMail(interaction.terminalId, terminal, context)].sort(
              (a, b) => mailOrder(b.date) - mailOrder(a.date),
            )
          : [],
      };
    }
  }

  function send(command: TerminalCommand): boolean {
    const result = execute(command);
    status = result.ok
      ? result.events.find((event) => event.type === "terminalActionCompleted")?.resultKey
      : (result.messageKey ?? result.reason);
    return result.ok;
  }

  function activate(current: NonNullable<ReturnType<typeof data>>): void {
    const { actor, mail, terminal } = current;
    if (panel === "body") {
      return;
    }
    if (panel === "mail") {
      const letter = mail[mailIndex];
      if (letter && send({ type: "terminalReadMail", actor, mail: letter.id })) {
        panel = "body";
      }
      return;
    }
    const action = terminal.actions[actionIndex];
    if (!action) {
      return;
    }
    if (
      terminalActionState(current.id, action, current.context) === "ready" &&
      action.confirm &&
      confirmation?.id !== action.id
    ) {
      confirmation = action;
      return;
    }
    const confirmed = confirmation?.id === action.id;
    confirmation = undefined;
    send({
      type: "terminalAction",
      actor,
      action: action.id,
      ...(confirmed ? { confirmed: true } : {}),
    });
  }

  function scrollBody(lines: number): void {
    bodyOffset = Math.max(0, Math.min(bodyMax, bodyOffset + lines));
  }

  return {
    acceptsTab: true,
    crt: true,
    onAction(action) {
      const current = data();
      if (!current) {
        return;
      }
      if (
        panel === "body" &&
        (action.type === "cancel" ||
          action.type === "switchPanel" ||
          (action.type === "move" && action.direction === "west"))
      ) {
        panel = "mail";
        return;
      }
      if (action.type === "cancel") {
        if (confirmation) {
          confirmation = undefined;
        } else {
          execute({ type: "endInteraction", actor: current.actor });
        }
        return;
      }
      if (
        !confirmation &&
        current.canHack &&
        (action.type === "openCharacter" ||
          (action.type === "pointer" &&
            action.kind === "click" &&
            hackArea &&
            contains(hackArea, action.cell)))
      ) {
        const result = execute({ type: "hackStart", actor: current.actor });
        status = result.ok ? undefined : (result.messageKey ?? result.reason);
        return;
      }
      if (!current.allowed) {
        return;
      }
      if (action.type === "confirm") {
        activate(current);
      } else if (confirmation) {
        return;
      } else if (action.type === "switchPanel") {
        panel = panel === "mail" ? "actions" : "mail";
      } else if (
        action.type === "move" &&
        (action.direction === "north" || action.direction === "south")
      ) {
        const delta = action.direction === "north" ? -1 : 1;
        if (panel === "mail") {
          mailIndex = Math.max(0, Math.min(current.mail.length - 1, mailIndex + delta));
          bodyOffset = 0;
        } else if (panel === "body") {
          scrollBody(delta);
        } else {
          actionIndex = Math.max(
            0,
            Math.min(current.terminal.actions.length - 1, actionIndex + delta),
          );
        }
      } else if (action.type === "scrollText" && panel === "body") {
        scrollBody(action.delta * bodyPage);
      } else if (action.type === "pointer" && action.kind !== "leave") {
        const cell = action.cell;
        if (action.kind === "move" && action.dragFrom && panel === "body") {
          scrollBody(scrollClick?.(cell, action.dragFrom) ?? 0);
        } else if (
          action.kind === "wheel" &&
          panel === "body" &&
          bodyArea &&
          contains(bodyArea, cell)
        ) {
          scrollBody(action.delta * 3);
        } else if (action.kind === "click") {
          if (mailArea && contains(mailArea, cell)) {
            const index = mailStart + cell.y - mailArea.y;
            if (current.mail[index]) {
              panel = "mail";
              if (mailIndex !== index) {
                bodyOffset = 0;
              }
              mailIndex = index;
            }
          } else if (actionsArea && contains(actionsArea, cell)) {
            const index = actionStart + cell.y - actionsArea.y;
            if (current.terminal.actions[index]) {
              panel = "actions";
              actionIndex = index;
              activate(current);
            }
          } else if (bodyArea && contains(bodyArea, cell)) {
            if (panel !== "body") {
              panel = "mail";
              activate(current);
            } else {
              scrollBody(scrollClick?.(cell) ?? 0);
            }
          }
        }
      }
    },
    render(term) {
      const current = data();
      if (!current || term.cols < 44 || term.rows < 15) {
        return;
      }
      const { terminal, id, context, mail } = current;
      const { cols, rows } = term;
      const put = (
        x: number,
        y: number,
        value: string,
        color: ColorId = "tech",
        width = cols - x - 1,
        bg: ColorId = "techBg",
      ) => print(term, x, y, value, color, bg, width);
      for (let y = 0; y < rows; y += 1) {
        put(0, y, " ".repeat(cols), "tech", cols);
      }
      frame(term, { x: 0, y: 0, width: cols, height: rows }, "techDim", "techBg");
      const service = text.t("ui.terminal.service", {
        time: formatGameDate(game.state.core.time, content.calendar).time,
      });
      put(2, 0, ` ${text.t(terminal.nameKey)} `, "tech", cols - service.length - 7);
      printRight(term, cols - 3, 0, ` ${service} `, "techDim", "techBg");
      const footer = rows - 4;
      hackArea = undefined;
      put(1, footer, "─".repeat(cols - 2), "techDim");
      const selectedAction =
        current.allowed && panel === "actions" ? terminal.actions[actionIndex] : undefined;
      const blockedReason =
        selectedAction && terminalActionState(id, selectedAction, context) === "unavailable"
          ? (selectedAction.deniedKey ?? "command.terminalUnavailable")
          : undefined;
      const statusLine =
        current.canHack && current.lockTicks > 0
          ? text.t("ui.hack.locked", { seconds: Math.ceil(current.lockTicks / TICKS_PER_SECOND) })
          : confirmation
            ? text.t("ui.terminal.confirm", { action: confirmation.nameKey })
            : text.t(
                status ??
                  (current.allowed
                    ? (blockedReason ?? "ui.terminal.ready")
                    : (terminal.deniedKey ?? "command.terminalDenied")),
              );
      put(2, footer + 1, `› ${statusLine}`);
      put(
        2,
        footer + 2,
        text.t(
          current.allowed
            ? panel === "body"
              ? "ui.terminal.controlsBody"
              : panel === "mail"
                ? "ui.terminal.controls"
                : "ui.terminal.controlsActions"
            : "ui.terminal.controlsDenied",
        ),
        "techDim",
      );
      if (current.canHack) {
        const button = text.t("ui.terminal.hack");
        const x = cols - button.length - 3;
        put(x, footer + 2, button);
        hackArea = { x, y: footer + 2, width: button.length, height: 1 };
      }
      if (!current.allowed) {
        put(3, 3, text.t("command.terminalDenied").toUpperCase());
        return;
      }

      const left = Math.floor(cols * 0.43);
      const split = Math.floor(footer * 0.59);
      const leftWidth = left - 3;
      for (let y = 1; y < footer; y += 1) {
        put(left, y, y === split ? "┤" : "│", "techDim");
      }
      put(1, split, "─".repeat(left - 1), "techDim");
      put(
        2,
        1,
        text.t("ui.terminal.inbox", { count: mail.length }),
        panel === "mail" ? "tech" : "techDim",
      );
      put(2, split + 1, text.t("ui.terminal.actions"), panel === "actions" ? "tech" : "techDim");

      const mailRows = Math.max(1, split - 3);
      const actionRows = Math.max(1, footer - split - 3);
      mailIndex = Math.max(0, Math.min(mailIndex, mail.length - 1));
      actionIndex = Math.max(0, Math.min(actionIndex, terminal.actions.length - 1));
      mailStart = Math.min(mailIndex, Math.max(mailStart, mailIndex - mailRows + 1));
      actionStart = Math.min(actionIndex, Math.max(actionStart, actionIndex - actionRows + 1));
      mailArea = { x: 2, y: 3, width: leftWidth, height: mailRows };
      actionsArea = { x: 2, y: split + 3, width: leftWidth, height: actionRows };

      if (!mail.length) {
        put(2, 3, text.t("ui.terminal.noMail"), "techDim", leftWidth);
      }
      mail.slice(mailStart, mailStart + mailRows).forEach((letter, row) => {
        const y = 3 + row;
        const selected = panel === "mail" && mailStart + row === mailIndex;
        const background = selected ? "tech" : "techBg";
        const foreground = selected
          ? "techBg"
          : panel === "body"
            ? "techDim"
            : (letter.tone ?? "tech");
        const unread = game.state.core.flags?.[terminalFlag(id, "mail", letter.id)] !== true;
        if (selected) {
          put(2, y, " ".repeat(leftWidth), foreground, leftWidth, background);
        }
        put(
          2,
          y,
          `${unread ? text.t("ui.terminal.unread") : " "} ${text.t(letter.subjectKey)}`,
          foreground,
          leftWidth,
          background,
        );
      });
      if (!terminal.actions.length) {
        put(2, split + 3, text.t("ui.terminal.noActions"), "techDim", leftWidth);
      }
      terminal.actions.slice(actionStart, actionStart + actionRows).forEach((action, row) => {
        const index = actionStart + row;
        const y = split + 3 + row;
        const selected = panel === "actions" && index === actionIndex;
        const progress = terminalActionState(id, action, context);
        const label =
          progress === "ready"
            ? ""
            : text.t(progress === "done" ? "ui.terminal.done" : "ui.terminal.restricted");
        const fg = selected ? "techBg" : progress === "ready" ? "tech" : "techDim";
        const bg = selected ? "tech" : "techBg";
        if (selected) {
          put(2, y, " ".repeat(leftWidth), fg, leftWidth, bg);
        }
        put(
          2,
          y,
          `${index + 1}  ${text.t(action.nameKey)}`,
          fg,
          leftWidth - (label ? label.length + 1 : 0),
          bg,
        );
        if (label) {
          printRight(term, left - 2, y, label, fg, bg);
        }
      });

      const reading = mail[mailIndex];
      const right = left + 2;
      const rightWidth = cols - right - 2;
      bodyArea = { x: right, y: 5, width: rightWidth, height: footer - 6 };
      bodyPage = Math.max(1, bodyArea.height - 1);
      bodyMax = 0;
      scrollClick = undefined;
      if (reading) {
        const tone = panel === "body" ? (reading.tone ?? "tech") : "techDim";
        put(
          right,
          1,
          `${digits(reading.date.day)}.${digits(reading.date.month)}.${reading.date.year} · ${digits(reading.date.hour)}:${digits(reading.date.minute)}`,
          "techDim",
          rightWidth,
        );
        const from = `${text.t("ui.terminal.from").toUpperCase()}: `;
        put(right, 2, from, "techDim", rightWidth);
        put(right + from.length, 2, text.t(reading.senderKey), "hero", rightWidth - from.length);
        const subject = `${text.t("ui.terminal.subject").toUpperCase()}: `;
        put(right, 3, subject, "techDim", rightWidth);
        put(
          right + subject.length,
          3,
          text.t(reading.subjectKey),
          "hero",
          rightWidth - subject.length,
        );
        put(right, 4, "─".repeat(rightWidth), "techDim");
        const lines = wrapText(scriptText(text, content, game.state, reading), rightWidth - 1);
        const height = bodyArea.height;
        bodyMax = Math.max(0, lines.length - height);
        bodyOffset = Math.min(bodyMax, bodyOffset);
        lines
          .slice(bodyOffset, bodyOffset + height)
          .forEach((line, row) => put(right, 5 + row, line, tone, rightWidth - 1));
        scrollClick = drawScrollbar(
          term,
          { x: right + rightWidth - 1, y: bodyArea.y },
          height,
          lines.length,
          bodyOffset,
          tone,
          "techDim",
          "techBg",
        );
      }
    },
  };
}
