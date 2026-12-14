import type { Translator } from "../../i18n";
import type { PsiAbilityId } from "../../sim/state/effects";
import type { PsiAbility } from "../../sim/templates";
import type { Rect } from "../widgets/box";
import { centered, contains, titledFrame } from "../widgets/box";
import { SelectionList } from "../widgets/selection-list";
import { print, shortcut } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

export interface PsiChoice {
  readonly id: PsiAbilityId;
  readonly ability: PsiAbility;
}

export function createPsiScreen(
  stack: ScreenStack,
  text: Translator,
  choices: readonly PsiChoice[],
  select: (choice: PsiChoice) => string | undefined,
): Screen {
  const list = new SelectionList(
    choices.map(({ ability }) => ({
      label: text.t("ui.psi.choice", { name: ability.nameKey, cost: ability.cost }),
    })),
  );
  let area: Rect | undefined;
  let message: string | undefined;
  function confirm(): void {
    const choice = choices[list.selected];
    if (choice) {
      message = select(choice);
    }
  }
  return {
    onAction(action) {
      if (action.type === "cancel" || action.type === "openPsi") {
        stack.pop();
      } else if (action.type === "confirm") {
        confirm();
      } else if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          list.move(action.direction === "north" ? -1 : 1, area?.height ?? choices.length, true);
          message = undefined;
        }
      } else if (
        action.type === "pointer" &&
        action.kind === "click" &&
        area &&
        contains(area, action.cell) &&
        list.selectRow(action.cell.y - area.y)
      ) {
        confirm();
      }
    },
    render(term) {
      const height = Math.min(choices.length, Math.max(1, term.rows - 6));
      const panel = centered(term, Math.min(48, term.cols), height + 6);
      titledFrame(term, panel, text.t("ui.psi.title"));
      area = { x: panel.x + 2, y: panel.y + 2, width: panel.width - 4, height };
      list.render(term, area);
      if (message) {
        print(term, area.x, area.y + height, text.t(message), "text", undefined, area.width);
      }
      const x = shortcut(term, area.x, area.y + height + 2, "Enter", text.t("ui.psi.choose"));
      shortcut(term, x + 3, area.y + height + 2, "Esc", text.t("ui.close"));
    },
  };
}
