import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import { centered, contains, frame } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { digitHeight, digitWidth, drawDigit } from "../widgets/seven-segment";
import { print } from "../widgets/text";
import type { Screen } from "./screen-stack";

const keys = [1, 2, 3, 4, 5, 6, 7, 8, 9, "clear", 0, "submit"] as const;
type Key = (typeof keys)[number];

export function createKeypadScreen(
  game: Game,
  text: Translator,
  execute: (command: Command) => ReturnType<Game["execute"]>,
  schedule?: (ms: number, clear: () => void) => () => void,
  blinks: () => boolean = () => true,
): Screen {
  let indicator: "open" | "error" | undefined;
  let cancelIndicator: (() => void) | undefined;
  let buttons: { key: Key; rect: Rect }[] = [];
  let selected: Key = 1;
  const actor = game.state.core.playerId;

  function send(command: Command): void {
    const result = execute(command);
    const session = game.state.core.interaction;
    if (
      result.ok &&
      command.type === "keypadSubmit" &&
      session?.kind === "keypad" &&
      session.status
    ) {
      showIndicator(session.status);
    }
  }

  function showIndicator(status: typeof indicator): void {
    cancelIndicator?.();
    indicator = status;
    if (status && schedule) {
      const phases = blinks() ? 7 : 1;
      const set = (phase: number) => {
        indicator = phase % 2 === 0 ? status : undefined;
        cancelIndicator =
          phase < phases ? schedule(phases === 1 ? 1400 : 200, () => set(phase + 1)) : undefined;
      };
      set(0);
    }
  }

  function press(key: Key): void {
    selected = key;
    if (key === "clear") {
      send({ type: "keypadClear", actor, backspace: true });
    } else if (key === "submit") {
      send({ type: "keypadSubmit", actor });
    } else {
      send({ type: "keypadPress", actor, digit: key });
    }
  }

  return {
    transparent: true,
    acceptsText: true,
    onEnter() {
      const session = game.state.core.interaction;
      if (session?.kind === "keypad") {
        showIndicator(session.status);
      }
    },
    onExit() {
      cancelIndicator?.();
    },
    onAction(action) {
      if (action.type === "cancel") {
        send({ type: "endInteraction", actor });
      } else if (action.type === "confirm") {
        press("submit");
      } else if (action.type === "editText" && action.key === "backspace") {
        press("clear");
      } else if (action.type === "text" && /^[0-9]$/u.test(action.text)) {
        press(Number(action.text) as Key);
      } else if (action.type === "selectNumber") {
        press(action.number as Key);
      } else if (action.type === "wait" || (action.type === "text" && action.text === " ")) {
        press(selected);
      } else if (action.type === "move") {
        const index = keys.indexOf(selected);
        const column = Math.min(
          2,
          Math.max(
            0,
            (index % 3) + Number(action.direction === "east") - Number(action.direction === "west"),
          ),
        );
        const row = Math.min(
          3,
          Math.max(
            0,
            Math.floor(index / 3) +
              Number(action.direction === "south") -
              Number(action.direction === "north"),
          ),
        );
        selected = keys[row * 3 + column]!;
      } else if (action.type === "pointer") {
        const hovered =
          action.kind === "leave"
            ? undefined
            : buttons.find(({ rect }) => contains(rect, action.cell))?.key;
        if (hovered !== undefined) {
          selected = hovered;
          if (action.kind === "click") {
            press(hovered);
          }
        }
      }
    },
    render(term) {
      const { core, location } = game.state;
      const session = core.interaction;
      buttons = [];
      if (session?.kind !== "keypad") {
        return;
      }
      const door = location.doors?.[session.cell];
      if (!door?.codeLock) {
        return;
      }
      const { length } = door.codeLock;
      const duration = Math.max(0, (door.codeLockedUntil ?? 0) - core.time);
      const display =
        session.status === "open"
          ? "OPEn"
          : duration > 0
            ? "bLOC"
            : session.status === "error"
              ? "Err"
              : session.entered.padEnd(length, " ");
      const digits = Math.max(length, display.length);
      const scale = term.rows >= 29 && (digitWidth(2) + 1) * digits + 6 <= term.cols ? 2 : 1;
      const gap = digitWidth(scale) + 1;
      const box = centered(
        term,
        Math.min(term.cols, Math.max(47, digits * gap + 6)),
        20 + digitHeight(scale),
      );
      const put = (x: number, y: number, value: string) =>
        print(term, x, y, value, "tech", "techBg", box.x + box.width - x - 1);
      for (let y = box.y; y < box.y + box.height; y += 1) {
        print(term, box.x, y, " ".repeat(box.width), "tech", "techBg", box.width);
      }
      frame(term, box, "techDim", "techBg");
      put(box.x + 2, box.y, ` ${text.t("ui.keypad.title")} `);
      const first = box.x + Math.floor((box.width - digits * gap + 1) / 2);
      for (let index = 0; index < digits; index += 1) {
        drawDigit(term, first + index * gap, box.y + 2, display[index] ?? " ", scale);
      }
      const line = box.y + digitHeight(scale) + 3;
      const center = box.x + Math.floor(box.width / 2);
      print(
        term,
        center - 5,
        line,
        "██",
        indicator === "open" ? "terminalLight" : "keypadGreenOff",
        "techBg",
      );
      print(
        term,
        center + 3,
        line,
        "██",
        indicator === "error" ? "danger" : "keypadRedOff",
        "techBg",
      );
      const lockX = box.x + box.width - 4;
      const lockY = box.y + box.height - 2;
      const label = text.t("ui.keypad.lockIndicator");
      print(term, lockX - [...label].length, lockY, label, "techDim", "techBg");
      print(term, lockX, lockY, "██", duration > 0 ? "warn" : "keypadAmberOff", "techBg");
      keys.forEach((key, index) => {
        const x = center - 10 + (index % 3) * 8;
        const y = line + 1 + Math.floor(index / 3) * 3;
        const label = key === "clear" ? "⌫" : key === "submit" ? "↵" : key;
        const rect = { x, y, width: 5, height: 3 };
        frame(term, rect, selected === key ? "tech" : "techDim", "techBg");
        term.put(x + 2, y + 1, String(label), selected === key ? "hero" : "tech", "techBg");
        buttons.push({ key, rect });
      });
    },
  };
}
