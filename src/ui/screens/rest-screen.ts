import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import { centered, contains, highlightRow, titledFrame } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { print } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";
import { createTextPrompt } from "./text-prompt";

export function createRestScreen(
  stack: ScreenStack,
  text: Translator,
  actor: number,
  atBed: boolean,
  execute: (command: Command) => ReturnType<Game["execute"]>,
): Screen {
  const choices = ["wait", "recover", ...(atBed ? ["sleep"] : [])];
  let selected = 0;
  let area: Rect | undefined;
  let error: string | undefined;

  function send(command: Command): void {
    const result = execute(command);
    error = result.ok ? undefined : (result.messageKey ?? result.reason);
  }

  function activate(): void {
    if (choices[selected] === "wait") {
      stack.push(
        createTextPrompt(
          stack,
          text,
          text.t("ui.rest.wait"),
          text.t("ui.rest.minutes"),
          (value) => {
            const minutes = /^\d+$/u.test(value.trim()) ? Number(value) : NaN;
            send({ type: "rest", actor, minutes });
          },
        ),
      );
    } else if (choices[selected] === "sleep") {
      send({ type: "sleep", actor });
    } else {
      send({ type: "rest", actor, untilRecovered: true });
    }
  }

  return {
    transparent: true,
    onAction(action) {
      if (action.type === "cancel") {
        stack.pop();
      } else if (action.type === "confirm") {
        activate();
      } else if (action.type === "move") {
        const delta = action.direction === "north" ? -1 : action.direction === "south" ? 1 : 0;
        selected = Math.max(0, Math.min(choices.length - 1, selected + delta));
      } else if (
        action.type === "pointer" &&
        action.kind === "click" &&
        area &&
        contains(area, action.cell)
      ) {
        selected = action.cell.y - area.y;
        activate();
      }
    },
    render(term) {
      const box = centered(term, Math.min(56, term.cols), choices.length + 7);
      for (let y = box.y; y < box.y + box.height; y += 1) {
        print(term, box.x, y, " ".repeat(box.width), "text", "panel", box.width);
      }
      titledFrame(term, box, text.t("ui.rest.title"));
      area = { x: box.x + 2, y: box.y + 2, width: box.width - 4, height: choices.length };
      choices.forEach((choice, index) => {
        const y = area!.y + index;
        if (index === selected) {
          highlightRow(term, area!.x, y, area!.width);
        }
        print(
          term,
          area!.x + 2,
          y,
          text.t(`ui.rest.${choice}`),
          "text",
          index === selected ? "selection" : "panel",
          area!.width - 2,
        );
      });
      if (error) {
        print(
          term,
          box.x + 2,
          box.y + box.height - 3,
          text.t(error),
          "warn",
          "panel",
          box.width - 4,
        );
      }
      print(
        term,
        box.x + 2,
        box.y + box.height - 2,
        text.t("ui.rest.controls"),
        "dim",
        "panel",
        box.width - 4,
      );
    },
  };
}
