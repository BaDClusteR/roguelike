import type { Translator } from "../i18n";
import type { Command } from "../sim/commands/command";
import { dialogView } from "../sim/dialog/dialog";
import { findChoice } from "../sim/dialog/steps";
import type { CommandResult, Game } from "../sim/game";
import { walkieCall, walkieFrequency } from "../sim/rules/walkie";
import type { ItemId } from "../sim/state/items";
import type { ContentRegistry } from "../sim/templates";
import { grain } from "./grain";
import type { InputAction } from "./input/input";
import { scriptText } from "./script-text";
import type { ColorId, Terminal } from "./terminal";
import { contains, fill } from "./widgets/box";
import type { Rect } from "./widgets/box";
import { print, wrapText } from "./widgets/text";
import { speechParts } from "./screens/dialog-lines";

/** Rows the strip takes from the bottom of the map. */
export const WALKIE_ROWS = 8;
const BODY = 14;
const SHAKE_MS = 900;

export interface WalkieStrip {
  /** Takes the walkie out: calls whoever is there, or shows the talk that already goes on. */
  show(item: ItemId): void;
  /** Whether the strip is drawn over the map now. */
  shown(): boolean;
  /** Whether the strip or its alarm needs frames of animation. */
  moving(): boolean;
  /** Takes an input before the world does; true when it was meant for the walkie. */
  onAction(action: InputAction): boolean;
  /** Draws the strip over the bottom of the map, or the shaking walkie above the status. */
  draw(term: Terminal, map: Rect, statusY: number, ms: number): void;
}

/**
 * A walkie-talkie as a strip over the map: the hero walks on while the voice talks, and answers
 * by digits. Esc puts the walkie away; the talk goes on, and a new line makes it shake.
 */
export function createWalkieStrip(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  submit: (command: Command) => CommandResult,
): WalkieStrip {
  let device: ItemId | undefined;
  let visible = false;
  /** What the voice had said when the strip was last looked at. */
  let heard = "";
  let answers: { readonly area: Rect; readonly index: number }[] = [];
  let alarm: Rect | undefined;

  const actor = () => game.state.core.playerId;
  // A save opened in the middle of a talk shows the walkie at once.
  visible = !!talk();
  heard = said(talk());

  function talk() {
    const { core, location } = game.state;
    const { interaction } = core;
    if (interaction?.kind !== "dialog" || interaction.device === undefined) {
      return;
    }
    const context = { state: game.state, content, subject: location.entities[core.playerId] };
    return { interaction, ...dialogView(interaction, context) };
  }

  /** A mark of what the voice has said so far: a new line changes it. */
  function said(open: ReturnType<typeof talk>): string {
    return open ? `${open.interaction.nodeId}:${open.interaction.history?.length ?? 0}` : "";
  }

  function held(): ItemId | undefined {
    const { core, location } = game.state;
    const items = location.entities[core.playerId]?.inventory?.items ?? [];
    const talking = talk()?.interaction.device;
    return items.find(({ id }) => id === (talking ?? device))?.id;
  }

  function answer(index: number): void {
    const open = talk();
    const choice = open?.choices[index];
    if (!open || !choice) {
      return;
    }
    submit({
      type: "dialogChoose",
      actor: actor(),
      node: open.interaction.nodeId,
      choice: choice.id,
    });
    heard = said(talk());
    if (!talk()) {
      visible = false;
    }
  }

  const say = (line: Parameters<typeof scriptText>[3]) =>
    speechParts(scriptText(text, content, game.state, line))
      .map(({ text }) => text)
      .join("");

  return {
    show(item) {
      device = item;
      visible = true;
      const item_ = game.state.location.entities[actor()]?.inventory?.items.find(
        ({ id }) => id === item,
      );
      if (!talk() && walkieCall(content, game.state, item_)) {
        submit({ type: "callWalkie", actor: actor(), item });
      }
      heard = said(talk());
    },
    shown: () => visible && held() !== undefined,
    moving() {
      return (visible && held() !== undefined) || (!!talk() && said(talk()) !== heard);
    },
    onAction(action) {
      const open = talk();
      if (!visible || held() === undefined) {
        // Hidden: a digit or a click on the shaking walkie takes it out again.
        const clicked =
          action.type === "pointer" &&
          action.kind === "click" &&
          !!alarm &&
          contains(alarm, action.cell);
        if (open && (action.type === "selectNumber" || clicked)) {
          visible = true;
          heard = said(open);
          return true;
        }
        return false;
      }
      if (action.type === "cancel") {
        visible = false;
        return true;
      }
      if (action.type === "selectNumber") {
        answer(action.number - 1);
        return true;
      }
      if (action.type === "pointer" && action.kind === "click") {
        const cell = action.cell;
        const index = answers.find(({ area }) => contains(area, cell))?.index;
        if (index !== undefined) {
          answer(index);
          return true;
        }
      }
      return false;
    },
    draw(term, map, statusY, ms) {
      answers = [];
      alarm = undefined;
      const open = talk();
      const item = held();
      if (!visible || item === undefined) {
        if (open && said(open) !== heard) {
          drawAlarm(term, map, statusY, ms);
        }
        return;
      }
      heard = said(open);
      const area = {
        x: map.x,
        y: map.y + map.height - WALKIE_ROWS,
        width: map.width,
        height: WALKIE_ROWS,
      };
      if (area.y < map.y) {
        return;
      }
      fill(term, area, "background");
      print(term, area.x, area.y, "─".repeat(area.width), "faint", "background");
      drawBody(term, area.x + 1, area.y + 1, item, ms, !!open);
      const words = { x: area.x + BODY + 3, y: area.y + 1, width: area.width - BODY - 4 };
      if (open) {
        drawTalk(term, { ...words, height: WALKIE_ROWS - 2 }, open);
      } else {
        for (let row = 0; row < WALKIE_ROWS - 2; row += 1) {
          print(
            term,
            words.x,
            words.y + row,
            hiss(words.width, row, ms),
            "walkieDim",
            "background",
          );
        }
      }
    },
  };

  /** The set itself: an amber window with the frequency and a beating voice. */
  function drawBody(term: Terminal, x: number, y: number, item: ItemId, ms: number, live: boolean) {
    const held = game.state.location.entities[actor()]?.inventory?.items.find(
      ({ id }) => id === item,
    );
    const kilohertz = walkieFrequency(content, held) ?? 0;
    const frequency = (kilohertz / 1000).toFixed(3).replace(".", ",");
    fill(term, { x, y, width: BODY, height: WALKIE_ROWS - 2 }, "walkieBody");
    print(term, x + 1, y, "┃", "dim", "walkieBody");
    fill(term, { x: x + 2, y: y + 1, width: BODY - 4, height: 2 }, "walkieGlass");
    print(term, x + 3, y + 1, frequency, "walkieLit", "walkieGlass");
    print(
      term,
      x + 3,
      y + 2,
      text.t(live ? "ui.walkie.linked" : "ui.walkie.noise"),
      "walkieDim",
      "walkieGlass",
    );
    const tick = Math.floor(ms / 140);
    const bars = Array.from({ length: BODY - 4 }, (_, column) => {
      const level = live ? grain(7, column, tick) : grain(9, column, tick) * 0.3;
      return level > 0.75 ? "█" : level > 0.5 ? "▆" : level > 0.3 ? "▃" : "▁";
    }).join("");
    print(term, x + 2, y + 3, bars, live ? "walkieLit" : "walkieDim", "walkieBody");
    print(term, x + 2, y + 5, "≡≡≡≡≡≡≡≡≡≡".slice(0, BODY - 4), "faint", "walkieBody");
  }

  function drawTalk(term: Terminal, area: Rect, open: NonNullable<ReturnType<typeof talk>>): void {
    const { x, width } = area;
    const replies = open.choices.map((choice, index) =>
      wrapText(`${index + 1}  ${say(choice)}`, width - 2).slice(0, 2),
    );
    const replyRows = replies.reduce((total, lines) => total + lines.length, 0);
    const keys = text.t(open.choices.length ? "ui.walkie.keys" : "ui.walkie.keysListen");
    const room = Math.max(1, area.height - replyRows - 1);
    const last = open.interaction.history?.at(-1);
    const mine =
      last && findChoice(content.dialogs?.[open.interaction.dialogId], last.node, last.choice);
    const voice: [string, ColorId][] = [
      ...(mine
        ? wrapText(`— ${say(mine)}`, width).map((row) => [row, "faint"] as [string, ColorId])
        : []),
      ...open.lines.flatMap((line) =>
        wrapText(say(line), width).map((row) => [row, "walkieLit"] as [string, ColorId]),
      ),
    ].slice(-room);
    voice.forEach(([line, tone], row) =>
      print(term, x, area.y + row, line, tone, "background", width),
    );
    let at = area.y + area.height - replyRows - 1;
    replies.forEach((lines, index) => {
      const row = { x, y: at, width, height: lines.length };
      answers.push({ area: row, index });
      lines.forEach((line, offset) =>
        print(term, x + (offset ? 3 : 0), at + offset, line, "text", "background", width),
      );
      at += lines.length;
    });
    print(term, x, area.y + area.height - 1, keys, "dim", "background", width);
  }

  /** The walkie put away has something new to say: it trembles above the status. */
  function drawAlarm(term: Terminal, map: Rect, statusY: number, ms: number): void {
    const label = ` ${text.t("ui.walkie.calling")} `;
    const width = [...label].length + 3;
    const phase = ms % SHAKE_MS;
    const shake = phase < 240 ? (Math.floor(phase / 60) % 2 ? 1 : -1) : 0;
    const x = map.x + map.width - width - 1 + shake;
    const y = statusY;
    alarm = { x, y, width, height: 1 };
    print(term, x, y, "▐▌", "walkieLit", "background");
    print(term, x + 2, y, label, "walkieLit", "background");
  }

  function hiss(width: number, row: number, ms: number): string {
    const tick = Math.floor(ms / 160);
    return Array.from({ length: width }, (_, column) => {
      const value = grain(41 + row, column, tick);
      return value > 0.93 ? "~" : value > 0.84 ? "·" : value > 0.7 ? "'" : " ";
    }).join("");
  }
}
