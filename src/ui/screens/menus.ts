import type { Translator } from "../../i18n";
import type { FontSettings } from "../font-settings";
import { FONT_SIZE } from "../font-settings";
import type { Rect } from "../widgets/box";
import { centered, contains, titledFrame } from "../widgets/box";
import { SelectionList } from "../widgets/selection-list";
import { print } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

export function createMainMenu(
  stack: ScreenStack,
  text: Translator,
  font: FontSettings,
  newGame: () => Screen,
): Screen {
  const items = [
    { label: text.t("ui.menu.newGame"), activate: () => stack.push(newGame()) },
    { label: text.t("ui.menu.continue"), disabled: true },
    { label: text.t("ui.menu.load"), disabled: true },
    {
      label: text.t("ui.menu.settings"),
      activate: () => stack.push(createSettings(stack, text, font)),
    },
  ];
  const list = new SelectionList(items);
  let area: Rect | undefined;

  return {
    onAction(action) {
      if (action.type === "confirm") {
        items[list.selected]?.activate?.();
      }
      if (action.type === "move") {
        if (action.direction === "north") {
          list.move(-1, items.length);
        }
        if (action.direction === "south") {
          list.move(1, items.length);
        }
      }
      if (
        action.type === "pointer" &&
        action.kind !== "leave" &&
        area &&
        contains(area, action.cell)
      ) {
        if (action.kind === "wheel") {
          list.scroll(action.delta, area.height);
        } else if (list.selectRow(action.cell.y - area.y) && action.kind === "click") {
          items[list.selected]?.activate?.();
        }
      }
    },
    render(term) {
      if (term.cols === 0 || term.rows === 0) {
        area = undefined;
        return;
      }
      const box = centered(term, 34, 9);
      titledFrame(term, box, text.t("ui.title"));
      area = { x: box.x + 3, y: box.y + 3, width: box.width - 6, height: items.length };
      list.render(term, area);
    },
  };
}

function createSettings(stack: ScreenStack, text: Translator, font: FontSettings): Screen {
  let controls: { decrease: Rect; increase: Rect; back: Rect } | undefined;

  return {
    onAction(action) {
      if (action.type === "cancel" || action.type === "confirm") {
        stack.pop();
      }
      if (action.type === "move") {
        if (action.direction === "west") {
          font.change(-1);
        }
        if (action.direction === "east") {
          font.change(1);
        }
      }
      if (action.type === "pointer" && action.kind === "click" && controls) {
        if (contains(controls.decrease, action.cell)) {
          font.change(-1);
        } else if (contains(controls.increase, action.cell)) {
          font.change(1);
        } else if (contains(controls.back, action.cell)) {
          stack.pop();
        }
      }
    },
    render(term) {
      if (term.cols === 0 || term.rows === 0) {
        controls = undefined;
        return;
      }
      const box = centered(term, 38, 8);
      titledFrame(term, box, text.t("ui.menu.settings"));
      const { x, y } = box;
      const row = y + 3;
      print(term, x + 3, row, text.t("ui.settings.fontSize"), "text");
      print(term, x + 21, row, "[−]", font.size > FONT_SIZE.min ? "text" : "dim");
      print(term, x + 25, row, `${font.size} px`, "text");
      print(term, x + 31, row, "[+]", font.size < FONT_SIZE.max ? "text" : "dim");
      const back = `[ ${text.t("ui.back")} ]`;
      print(term, x + 3, y + 5, back, "text");
      controls = {
        decrease: { x: x + 21, y: row, width: 3, height: 1 },
        increase: { x: x + 31, y: row, width: 3, height: 1 },
        back: { x: x + 3, y: y + 5, width: [...back].length, height: 1 },
      };
    },
  };
}
