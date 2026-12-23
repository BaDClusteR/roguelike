import type { Translator } from "../i18n";
import type { Screen, ScreenStack } from "../ui/screens/screen-stack";
import { fill, frame } from "../ui/widgets/box";
import { drawScrollbar } from "../ui/widgets/scrollbar";
import { print, wrapText } from "../ui/widgets/text";
import type { ConsoleEditor } from "./console-editor";

interface ConsoleOptions {
  readonly text: Translator;
  readonly editor: ConsoleEditor;
  readonly entries: () => readonly string[];
  readonly names: readonly string[];
  readonly channels: () => string;
  readonly output: (line: string) => void;
  readonly run: (line: string) => Promise<void>;
  readonly close: () => void;
}

export function createConsoleScreen(stack: ScreenStack, options: ConsoleOptions): Screen {
  const { text, editor } = options;
  let offset = 0;
  let maxOffset = 0;
  let page = 1;
  let pending = false;
  let scrollClick: ReturnType<typeof drawScrollbar>;

  function scroll(lines: number): void {
    offset = Math.max(0, Math.min(maxOffset, offset + lines));
  }

  return {
    transparent: true,
    acceptsText: true,
    acceptsPaste: true,
    onExit: options.close,
    onAction(action) {
      switch (action.type) {
        case "cancel": {
          stack.pop();
          break;
        }
        case "paste": {
          editor.insert(action.text.replace(/[\r\n\t]+/gu, " ").replace(/\p{Cc}/gu, ""));
          break;
        }
        case "text": {
          editor.insert(action.text);
          break;
        }
        case "move": {
          if (action.direction === "north" || action.direction === "south") {
            editor.recall(action.direction === "north" ? -1 : 1);
          } else if (action.direction === "west" || action.direction === "east") {
            editor.move(action.direction === "west" ? -1 : 1);
          }
          break;
        }
        case "editText": {
          if (action.key === "complete") {
            const matches = editor.complete(options.names);
            if (matches.length > 1) {
              options.output(matches.join("  "));
              offset = 0;
            }
          } else {
            editor.edit(action.key);
          }
          break;
        }
        case "confirm": {
          if (pending) {
            break;
          }
          const line = editor.submit();
          if (line) {
            offset = 0;
            options.output(`> ${line}`);
            pending = true;
            void options.run(line).finally(() => {
              pending = false;
              stack.requestRender();
            });
          }
          break;
        }
        case "scrollText": {
          scroll(-action.delta * (action.line ? 1 : page));
          break;
        }
        case "pointer": {
          if (action.kind === "wheel") {
            scroll(-action.delta);
          } else if (action.kind === "click") {
            scroll(-(scrollClick?.(action.cell) ?? 0));
          } else if (action.kind === "move" && action.dragFrom) {
            scroll(-(scrollClick?.(action.cell, action.dragFrom) ?? 0));
          }
          break;
        }
        case "eat":
        case "heal":
        case "openJournal":
        case "openSites":
        case "panCamera":
        case "openMinimap":
        case "inspect":
        case "switchPanel":
        case "shift":
        case "commitTrade":
        case "selectNumber":
        case "talk":
        case "wait":
        case "rest":
        case "openRest":
        case "toggleLight":
        case "openLog":
        case "openHelp":
        case "aimAttack":
        case "aimDoor":
        case "interact":
        case "aimShot":
        case "aimZone":
        case "showWounds":
        case "focusAttack":
        case "showPerks":
        case "showStatistics":
        case "cycleTarget":
        case "reload":
        case "unload":
        case "openInventory":
        case "openPsi":
        case "openCharacter":
        case "quickSave":
        case "quickLoad":
        case "exportSave":
        case "importSave":
        case "pickUp":
        case "dropItem":
        case "throwItem":
        case "useBelt":
        case "takeRadio":
        case "takeWalkie":
        case "splitStack":
        case "changeFontSize":
        case "devConsole":
        case "devCoordinates":
        case "devMetrics": {
          break;
        }
      }
    },
    render(term) {
      scrollClick = undefined;
      if (term.rows < 12 || term.cols < 20) {
        return;
      }
      const box = { x: 1, y: 1, width: term.cols - 2, height: Math.floor(term.rows / 2) };
      fill(term, box, "panel");
      frame(term, box, "faint", "panel");
      const left = box.x + 2;
      const width = box.width - 4;
      print(
        term,
        left,
        box.y + 1,
        `${text.t("dev.console.title")}   ${options.channels()}`,
        "hero",
        "panel",
        width,
      );
      print(term, left, box.y + 2, text.t("dev.console.controls"), "dim", "panel", width);
      const lines = options.entries().flatMap((line) => wrapText(line, width - 1));
      page = Math.max(1, box.height - 5);
      maxOffset = Math.max(0, lines.length - page);
      scroll(0);
      const end = lines.length - offset;
      scrollClick = drawScrollbar(
        term,
        { x: left + width - 1, y: box.y + 3 },
        page,
        lines.length,
        maxOffset - offset,
        "dim",
        "faint",
        "panel",
      );
      lines.slice(Math.max(0, end - page), end).forEach((line, index) => {
        print(term, left, box.y + 3 + index, line, "text", "panel", width);
      });
      const y = box.y + box.height - 2;
      const room = width - 2;
      const start = Math.max(0, editor.cursor - room + 1);
      print(term, left, y, "> ", "hero", "panel");
      const input = [...editor.input];
      print(term, left + 2, y, input.slice(start, start + room).join(""), "text", "panel", room);
      term.put(
        left + 2 + editor.cursor - start,
        y,
        input[editor.cursor] ?? " ",
        "background",
        "hero",
      );
    },
  };
}
