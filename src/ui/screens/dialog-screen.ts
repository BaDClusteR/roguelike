import type { Translator } from "../../i18n";
import type { DialogCommand } from "../../sim/commands/command";
import { dialogView } from "../../sim/dialog/dialog";
import { disposition, replyRows, transcript } from "./dialog-lines";
import type { Game } from "../../sim/game";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import type { Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill, frame } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { drawTextParts, print, printRight } from "../widgets/text";
import type { Screen } from "./screen-stack";

export function createDialogScreen(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  execute: (command: DialogCommand) => ReturnType<Game["execute"]>,
): Screen {
  let selection = 0;
  let firstChoice = 0;
  let lineOffset = 0;
  let lastTurn = -1;
  let historyFocus = false;
  let latest = 0;
  let replies: ReturnType<typeof replyRows> = [];
  let maxOffset = 0;
  let pageSize = 1;
  let optionRows = 1;
  let optionsArea: Rect | undefined;
  let closeArea: Rect | undefined;
  let rejection: string | undefined;
  let textScrollClick: ReturnType<typeof drawScrollbar>;
  let optionsScrollClick: ReturnType<typeof drawScrollbar>;

  function data() {
    const { core, location } = game.state;
    const interaction = core.interaction;
    if (interaction?.kind !== "dialog") {
      return;
    }
    const player = location.entities[core.playerId];
    const npc = location.entities[interaction.npcId];
    const context = { state: game.state, content, subject: player, speaker: npc };
    const { lines, choices } = dialogView(interaction, context);
    return { actor: core.playerId, interaction, lines, npc, choices, context };
  }

  function act(command: DialogCommand): void {
    const result = execute(command);
    rejection = result.ok ? undefined : (result.messageKey ?? result.reason);
  }

  function scroll(delta: number): void {
    lineOffset = Math.max(0, Math.min(maxOffset, lineOffset + delta));
  }

  function select(index: number, count: number): void {
    selection = Math.max(0, Math.min(count - 1, index));
    const start = replies.findIndex((row) => row.index === selection);
    if (start >= 0) {
      const end = start + replies.filter((row) => row.index === selection).length - 1;
      firstChoice = Math.min(start, Math.max(firstChoice, end - optionRows + 1));
    }
  }

  function focusHistory(value: boolean) {
    historyFocus = value;
    if (!value) {
      lineOffset = latest;
    }
  }

  return {
    acceptsTab: true,
    onAction(action) {
      const dialog = data();
      if (!dialog) {
        return;
      }
      const { choices, actor, interaction } = dialog;
      let requested: number | undefined;
      if (
        action.type === "cancel" ||
        (action.type === "pointer" &&
          action.kind === "click" &&
          closeArea &&
          contains(closeArea, action.cell))
      ) {
        act({ type: "endInteraction", actor });
      } else if (action.type === "switchPanel") {
        focusHistory(!historyFocus && maxOffset > 0);
      } else if (action.type === "selectNumber") {
        requested = action.number - 1;
      } else if (action.type === "confirm") {
        if (historyFocus) {
          focusHistory(false);
        } else {
          requested = selection;
        }
      } else if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          if (historyFocus) {
            scroll(action.direction === "north" ? -1 : 1);
          } else if (choices.length) {
            select(
              (selection + (action.direction === "north" ? -1 : 1) + choices.length) %
                choices.length,
              choices.length,
            );
          }
        } else if (action.direction === "west" || action.direction === "east") {
          scroll(action.direction === "west" ? -1 : 1);
        }
      } else if (action.type === "scrollText") {
        scroll(action.delta * pageSize);
      } else if (action.type === "pointer" && action.kind !== "leave") {
        const dragFrom = action.kind === "move" ? action.dragFrom : undefined;
        if (action.kind === "click" || dragFrom) {
          const lineDelta = textScrollClick?.(action.cell, dragFrom);
          const optionsDelta = optionsScrollClick?.(action.cell, dragFrom);
          if (lineDelta !== undefined) {
            scroll(lineDelta);
            return;
          }
          if (optionsDelta !== undefined) {
            firstChoice = Math.max(
              0,
              Math.min(replies.length - optionRows, firstChoice + optionsDelta),
            );
            selection = Math.max(
              replies[firstChoice]!.index,
              Math.min(replies[firstChoice + optionRows - 1]!.index, selection),
            );
            historyFocus = false;
            return;
          }
        }
        const option =
          optionsArea && contains(optionsArea, action.cell)
            ? replies[firstChoice + action.cell.y - optionsArea.y]?.index
            : undefined;
        if (action.kind === "wheel") {
          if (option !== undefined) {
            historyFocus = false;
            select(selection + action.delta, choices.length);
          } else {
            scroll(action.delta);
          }
        } else if (option !== undefined && option < choices.length) {
          if (action.kind === "click") {
            requested = option;
          } else {
            historyFocus = false;
            selection = option;
          }
        }
      }
      const choice = requested === undefined ? undefined : choices[requested];
      if (choice) {
        act({ type: "dialogChoose", actor, node: interaction.nodeId, choice: choice.id });
      }
    },
    render(term: Terminal) {
      textScrollClick = optionsScrollClick = undefined;
      const dialog = data();
      if (!dialog || term.cols < 12 || term.rows < 8) {
        optionsArea = undefined;
        closeArea = undefined;
        return;
      }
      const { interaction, lines, npc, choices, context } = dialog;
      const { core, location } = context.state;
      const x = term.cols >= 50 ? 3 : 2;
      const width = term.cols - 2 * x;
      const footer = term.rows - 2;
      const name = creatureTemplate(content, npc?.templateId)?.nameKey ?? "creature.unknown.name";
      const status = disposition(context, text, name);
      const place = text.has(`${location.id}.short`)
        ? `${location.id}.short`
        : (core.world?.locations[location.id]?.nameKey ?? `${location.id}.name`);
      const title = text.t(name).toUpperCase() + (text.has(place) ? ` · ${text.t(place)}` : "");
      frame(term, { x: 0, y: 0, width: term.cols, height: term.rows }, "faint");
      const statusX = term.cols - x - [...status.value].length - 1;
      const showStatus = statusX > x + 5;
      print(
        term,
        x - 1,
        0,
        ` ${title} `,
        "text",
        undefined,
        (showStatus ? statusX : term.cols) - x,
      );
      if (showStatus) {
        print(term, statusX, 0, ` ${status.value} `, status.color);
      }

      replies = replyRows(choices, context, text, width - 4);
      optionRows = Math.max(1, Math.min(7, Math.floor((term.rows - 5) / 2)));
      const separator = footer - optionRows - (term.rows >= 20 ? 2 : 1);
      const top = term.rows >= 18 ? 2 : 1;
      const { rows, activeStart, indent } = transcript(
        context,
        text,
        interaction,
        lines,
        name,
        width,
      );
      pageSize = separator - top;
      maxOffset = Math.max(0, rows.length - pageSize);
      latest = Math.min(activeStart, maxOffset);
      const turn = interaction.history?.length ?? 0;
      if (lastTurn !== turn) {
        lastTurn = turn;
        selection = firstChoice = 0;
        focusHistory(false);
      }
      scroll(0);
      if (!maxOffset) {
        historyFocus = false;
      }
      rows.slice(lineOffset, lineOffset + pageSize).forEach(({ speaker, parts }, index) => {
        const y = top + index;
        if (speaker) {
          print(term, x, y, speaker.value, speaker.color, undefined, width);
        }
        if (parts) {
          drawTextParts(term, x + indent, y, width - indent, parts, "dim");
        }
      });
      const scrollX = term.cols - 2;
      textScrollClick = drawScrollbar(
        term,
        { x: scrollX, y: top },
        pageSize,
        rows.length,
        lineOffset,
        historyFocus ? "hero" : "dim",
        "faint",
        "background",
      );
      print(term, 1, separator, "─".repeat(term.cols - 2), "faint");
      optionsArea = { x, y: separator + 1, width, height: optionRows };
      firstChoice = Math.max(0, Math.min(firstChoice, replies.length - optionRows));
      replies
        .slice(firstChoice, firstChoice + optionRows)
        .forEach(({ index, first, parts, labels }, row) => {
          const y = separator + 1 + row;
          const active = index === selection && !historyFocus;
          const bg = active ? "selection" : undefined;
          if (bg) {
            fill(term, { x, y, width, height: 1 }, bg);
            if (first) {
              term.put(x + 1, y, "›", "hero", bg);
            }
          }
          const spoken = active ? "text" : "dim";
          const line = parts.map(
            (part) =>
              ({
                text: part.text,
                tone: part.action ? (active ? "dim" : "faint") : spoken,
              }) as const,
          );
          drawTextParts(term, x + 3, y, width - 4, line, spoken, bg);
          let right = x + width - 2;
          for (const label of [...labels].reverse()) {
            printRight(term, right, y, label.value, label.color, bg);
            right -= [...label.value].length + 2;
          }
        });
      optionsScrollClick = drawScrollbar(
        term,
        { x: scrollX, y: separator + 1 },
        optionRows,
        replies.length,
        firstChoice,
        "text",
        "faint",
        "background",
      );
      const close = text.t("ui.dialog.close");
      const closeX = Math.max(x, term.cols - x - [...close].length);
      print(term, closeX, footer, close, "text", undefined, term.cols - 1 - closeX);
      closeArea = { x: closeX, y: footer, width: [...close].length, height: 1 };
      const help = text.t(historyFocus ? "ui.dialog.history" : "ui.dialog.keys");
      const compact = text.t(historyFocus ? "ui.dialog.shortHistory" : "ui.dialog.shortKeys");
      const room = closeX - x - 1;
      print(
        term,
        x,
        footer,
        rejection ? text.t(rejection) : [...help].length <= room ? help : compact,
        rejection ? "warn" : "dim",
        undefined,
        room,
      );
    },
  };
}
