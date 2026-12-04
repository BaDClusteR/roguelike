import type { Translator } from "../../i18n";
import type { DialogCommand } from "../../sim/commands/command";
import { availableChoices, dialogNode } from "../../sim/dialog/dialog";
import type { GameEvent } from "../../sim/events/event";
import type { Game } from "../../sim/game";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import { scriptText } from "../script-text";
import type { Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, highlightRow, titledFrame } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { drawTextParts, print, printRight, wrapText, wrapTextParts } from "../widgets/text";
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
  let lastNode: string | undefined;
  let maxOffset = 0;
  let pageSize = 1;
  let optionRows = 1;
  let optionsArea: Rect | undefined;
  let closeArea: Rect | undefined;
  let handover: Extract<GameEvent, { type: "parleyHandover" }> | undefined;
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
    const node = dialogNode(content, interaction);
    if (node) {
      const choices = availableChoices(interaction, {
        state: game.state,
        content,
        subject: player,
      });
      return { actor: core.playerId, interaction, node, npc, choices };
    }
  }

  function act(command: DialogCommand): void {
    const result = execute(command);
    if (result.ok) {
      handover = result.events.find((event) => event.type === "parleyHandover");
    }
    rejection = result.ok ? undefined : (result.messageKey ?? result.reason);
  }

  function scroll(delta: number): void {
    lineOffset = Math.max(0, Math.min(maxOffset, lineOffset + delta));
  }

  function select(index: number, count: number): void {
    selection = Math.max(0, Math.min(count - 1, index));
    firstChoice = Math.max(
      0,
      Math.min(selection, Math.max(firstChoice, selection - optionRows + 1)),
    );
  }

  return {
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
      } else if (action.type === "selectNumber") {
        requested = action.number - 1;
      } else if (action.type === "confirm") {
        requested = selection;
      } else if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          select(selection + (action.direction === "north" ? -1 : 1), choices.length);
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
              Math.min(choices.length - optionRows, firstChoice + optionsDelta),
            );
            select(
              Math.max(firstChoice, Math.min(firstChoice + optionRows - 1, selection)),
              choices.length,
            );
            return;
          }
        }
        const option =
          optionsArea && contains(optionsArea, action.cell)
            ? firstChoice + action.cell.y - optionsArea.y
            : undefined;
        if (action.kind === "wheel") {
          if (option !== undefined) {
            select(selection + action.delta, choices.length);
          } else {
            scroll(action.delta);
          }
        } else if (option !== undefined && option < choices.length) {
          if (action.kind === "click") {
            requested = option;
          } else {
            select(option, choices.length);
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
      const { interaction, node, npc, choices } = dialog;
      if (lastNode !== interaction.nodeId) {
        lastNode = interaction.nodeId;
        selection = firstChoice = lineOffset = 0;
      }
      const x = 3;
      const width = term.cols - 6;
      const footer = term.rows - 2;
      const name = creatureTemplate(content, npc?.templateId)?.nameKey ?? "creature.unknown.name";
      titledFrame(term, { x: 0, y: 0, width: term.cols, height: term.rows }, text.t(name));
      const spoken = wrapText(scriptText(text, content, game.state, node), width - 1);
      const giver = handover && game.state.location.entities[handover.giver];
      const giverName = creatureTemplate(content, giver?.templateId)?.nameKey ?? name;
      const narration = handover
        ? wrapTextParts(
            text.parts("ui.dialog.handover", {
              giver: { kind: "nounKey", key: giverName },
              subject: { kind: "nounKey", key: giverName },
              items: {
                kind: "nounList",
                keys: handover.items.map(({ id }) => content.items?.[id]?.nameKey ?? id),
                counts: handover.items.map(({ count }) => count),
              },
            }),
            width - 1,
          )
        : [];
      const lineCount = spoken.length + narration.length;
      optionRows = Math.min(
        Math.max(1, choices.length),
        Math.max(1, Math.floor((term.rows - 5) / 2)),
      );
      pageSize = Math.max(1, Math.min(lineCount, footer - 3 - optionRows));
      maxOffset = Math.max(0, lineCount - pageSize);
      scroll(0);
      select(selection, choices.length);
      for (let row = 0; row < pageSize; row += 1) {
        const index = lineOffset + row;
        if (index < spoken.length) {
          print(term, x, 1 + row, spoken[index]!, "text", undefined, width - 1);
        } else {
          drawTextParts(term, x, 1 + row, width - 1, narration[index - spoken.length]!, "dim");
        }
      }
      const separator = pageSize + 1;
      textScrollClick = drawScrollbar(
        term,
        { x: x + width - 1, y: 1 },
        pageSize,
        lineCount,
        lineOffset,
        "text",
        "faint",
        "background",
      );
      if (maxOffset > 0) {
        printRight(
          term,
          term.cols - 3,
          separator,
          text.t("ui.dialog.page", {
            from: lineOffset + 1,
            to: lineOffset + pageSize,
            count: lineCount,
          }),
          "dim",
        );
      }
      optionsArea = { x, y: separator + 1, width, height: optionRows };
      choices.slice(firstChoice, firstChoice + optionRows).forEach((choice, row) => {
        const index = firstChoice + row;
        const y = optionsArea!.y + row;
        const active = index === selection;
        if (active) {
          highlightRow(term, x, y, width);
        }
        print(
          term,
          x + 2,
          y,
          `${index + 1}. ${scriptText(text, content, game.state, choice)}`,
          active ? "text" : "dim",
          active ? "selection" : undefined,
          width - 3,
        );
      });
      optionsScrollClick = drawScrollbar(
        term,
        { x: x + width - 1, y: optionsArea.y },
        optionRows,
        choices.length,
        firstChoice,
        "text",
        "faint",
        "background",
      );
      const close = text.t("ui.dialog.close");
      const closeX = Math.max(x, term.cols - 3 - [...close].length);
      print(term, closeX, footer, close, "text", undefined, term.cols - 1 - closeX);
      closeArea = { x: closeX, y: footer, width: [...close].length, height: 1 };
      if (rejection) {
        print(term, x, footer, text.t(rejection), "warn", undefined, closeX - x - 1);
      }
    },
  };
}
