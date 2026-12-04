import type { Translator } from "../../i18n";
import { bindings } from "../input/bindings";
import { centered, titledFrame } from "../widgets/box";
import { print, shortcut } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

const keyNames: Readonly<Partial<Record<string, string>>> = {
  ArrowUp: "↑",
  ArrowRight: "→",
  ArrowDown: "↓",
  ArrowLeft: "←",
  "Shift+ArrowUp": "Shift+↑",
  "Shift+ArrowRight": "Shift+→",
  "Shift+ArrowDown": "Shift+↓",
  "Shift+ArrowLeft": "Shift+←",
  Escape: "Esc",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Equal: "+",
  "Shift+Equal": "+",
  NumpadAdd: "+",
  Minus: "−",
  NumpadSubtract: "−",
  "Shift+Slash": "?",
  "Shift+Digit7": "?",
  "Shift+KeyT": "Shift+T",
  "Shift+KeyR": "Shift+R",
  "Shift+KeyJ": "Shift+J",
};

function helpGroups(text: Translator, source: typeof bindings) {
  const sections = new Map<string, Map<string, Set<string>>>();
  for (const { section, label, codes } of source) {
    const rows = sections.get(section) ?? new Map<string, Set<string>>();
    sections.set(section, rows);
    const keys = rows.get(label) ?? new Set<string>();
    rows.set(label, keys);
    for (const code of codes) {
      keys.add(
        code === "Space"
          ? text.t("ui.keys.space")
          : (keyNames[code] ?? code.replace(/^(Key|Numpad)/u, "")),
      );
    }
  }
  return sections;
}

export function createHelpScreen(stack: ScreenStack, text: Translator, source = bindings): Screen {
  const groups = helpGroups(text, source);
  const height = [...groups.values()].reduce((rows, group) => rows + 1 + group.size, 4);
  let offset = 0;
  let visibleRows = height;
  return {
    onAction(action) {
      if (action.type === "cancel" || action.type === "openHelp") {
        stack.pop();
      } else if (action.type === "move") {
        const step = action.direction === "south" ? 1 : action.direction === "north" ? -1 : 0;
        offset = Math.max(0, Math.min(height - visibleRows, offset + step));
      }
    },
    render(term) {
      const box = centered(term, Math.min(80, term.cols), Math.min(height, term.rows));
      if (box.height < 5 || box.width < 10) {
        return;
      }
      visibleRows = box.height;
      offset = Math.min(offset, height - visibleRows);
      titledFrame(term, box, text.t("ui.help.title"));
      let row = 2 - offset;
      const x = box.x + 2;
      for (const [section, group] of groups) {
        if (row >= 1 && row < box.height - 2) {
          print(term, x, box.y + row, text.t(`ui.help.section.${section}`), "dim");
        }
        row += 1;
        for (const [label, keys] of group) {
          if (row >= 1 && row < box.height - 2) {
            print(term, x, box.y + row, [...keys].join(" "), "text", undefined, 39);
            print(
              term,
              x + 40,
              box.y + row,
              text.t(`ui.help.${label}`),
              "dim",
              undefined,
              box.width - 44,
            );
          }
          row += 1;
        }
      }
      shortcut(term, x, box.y + box.height - 2, "Esc", text.t("ui.close"));
    },
  };
}
