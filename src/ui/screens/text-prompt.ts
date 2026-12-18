import type { Translator } from "../../i18n";
import { centered, fill, titledFrame } from "../widgets/box";
import { print } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

export function createTextPrompt(
  stack: ScreenStack,
  text: Translator,
  title: string,
  hint: string,
  accept: (value: string) => void,
): Screen {
  let value = "";
  return {
    acceptsText: true,
    acceptsPaste: true,
    onAction(action) {
      if (action.type === "cancel") {
        stack.pop();
      } else if (action.type === "confirm") {
        stack.pop();
        accept(value);
      } else if (action.type === "text" || action.type === "paste") {
        value = [...value, ...action.text.replace(/\s+/gu, " ")].slice(0, 64).join("");
      } else if (action.type === "editText" && action.key === "backspace") {
        value = [...value].slice(0, -1).join("");
      }
    },
    render(term) {
      const box = centered(term, Math.min(72, term.cols), 9);
      fill(term, box, "background");
      titledFrame(term, box, title);
      print(term, box.x + 2, box.y + 2, hint, "dim", undefined, box.width - 4);
      print(
        term,
        box.x + 2,
        box.y + 4,
        `› ${[...value].slice(-(box.width - 6)).join("")}▏`,
        "hero",
      );
      print(term, box.x + 2, box.y + 6, text.t("ui.save.promptControls"), "dim");
    },
  };
}
