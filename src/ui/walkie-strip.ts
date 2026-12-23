import type { Translator } from "../i18n";
import type { Command } from "../sim/commands/command";
import { dialogView } from "../sim/dialog/dialog";
import { findChoice } from "../sim/dialog/steps";
import type { CommandResult, Game } from "../sim/game";
import { walkieCall, walkieFrequency } from "../sim/rules/walkie";
import type { ItemId } from "../sim/state/items";
import type { ContentRegistry } from "../sim/templates";
import { grain } from "./grain";
import { HalfCells, smoothNoise } from "./half-cells";
import type { InputAction } from "./input/input";
import { scriptText } from "./script-text";
import type { ColorId, Terminal } from "./terminal";
import { contains, fill } from "./widgets/box";
import type { Rect } from "./widgets/box";
import { print, wrapText } from "./widgets/text";
import { speechParts } from "./screens/dialog-lines";

/** Rows the strip takes from the bottom of the map. */
export const WALKIE_ROWS = 12;
/** The set itself, in cells; its antenna rises this many rows over the map. */
const BODY = 14;
const ANTENNA = 5;
/** Where the words begin, right of the set. */
const WORDS = 18;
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
  /** The answer under the mouse: it is lit like a chosen line. */
  let pointed: number | undefined;
  let alarm: Rect | undefined;

  const actor = () => game.state.core.playerId;
  // A save opened in the middle of a talk shows the walkie at once.
  visible = !!talk();
  /** Whether a talk went on at the last frame: cut off by the other side, the walkie goes away. */
  let talking = visible;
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
      if (action.type === "pointer" && action.kind === "move") {
        pointed = answers.find(({ area }) => contains(area, action.cell))?.index;
        return false;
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
      if (talking && !open) {
        visible = false;
      }
      talking = !!open;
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
      fill(term, area, "walkieStrip");
      drawBody(term, area, item, ms, !!open);
      const words = { x: area.x + WORDS, y: area.y + 1, width: area.width - WORDS - 2 };
      if (open) {
        drawTalk(term, { ...words, height: WALKIE_ROWS - 1 }, open);
      } else {
        for (let row = 0; row < WALKIE_ROWS - 2; row += 1) {
          print(
            term,
            words.x,
            words.y + row,
            hiss(words.width, row, ms),
            "walkieAmberDark",
            "walkieStrip",
          );
        }
      }
    },
  };

  /**
   * The set itself, drawn in dots: a worn olive body with rounded corners, its antenna rising over
   * the map, an amber window with the frequency, the beating voice and the speaker grille.
   */
  function drawBody(term: Terminal, area: Rect, item: ItemId, ms: number, live: boolean) {
    const held = game.state.location.entities[actor()]?.inventory?.items.find(
      ({ id }) => id === item,
    );
    const kilohertz = walkieFrequency(content, held) ?? 0;
    const frequency = (kilohertz / 1000).toFixed(3).replace(".", ",");
    const top = Math.max(0, area.y - ANTENNA);
    const lift = area.y - top;
    const dots = new HalfCells(BODY + 2, WALKIE_ROWS + lift);
    const floor = lift * 2;
    // The antenna: thicker at its foot, ribbed along.
    for (let dy = 0; dy < floor + 2; dy += 1) {
      const thick = dy > floor - 5 ? 4 : 2;
      for (let dx = 0; dx < thick; dx += 1) {
        const tone = dx ? "walkieGrime" : dy % 3 ? "walkieMesh" : "walkieOlive";
        dots.dot(4 + dx - (thick === 4 ? 1 : 0), dy, tone);
      }
    }
    const height = WALKIE_ROWS * 2;
    for (let dy = 0; dy < height; dy += 1) {
      for (let dx = 0; dx < BODY; dx += 1) {
        const corner = Math.min(dx, BODY - 1 - dx) + Math.min(dy, height - 1 - dy);
        if (corner < 2) {
          continue;
        }
        const x = 1 + dx;
        const y = floor + dy;
        if (dx < 1 || dy < 1) {
          dots.dot(x, y, "walkieRim");
        } else if (dx > BODY - 2 || dy > height - 2) {
          dots.dot(x, y, "walkieEdge");
        } else {
          const light = dx / BODY;
          dots.mix(x, y, [
            ["walkieOlive", 1 - light],
            ["walkieBody", light],
          ]);
          const wear = smoothNoise(651, dx / 8, dy / 9) * 0.35 + grain(651, dx, dy) * 0.1;
          dots.dot(x, y, "walkieGrime", wear);
        }
      }
    }
    // The voice beats in four steps of dots; a dead channel only flickers.
    const tick = Math.floor(ms / 90);
    for (let column = 0; column < 8; column += 1) {
      const beat = live
        ? Math.abs(Math.sin(ms / 170 + column * 0.55) * Math.sin(ms / 610 + column * 0.17))
        : grain(601, column, tick) * 0.45;
      const high = Math.round(beat * 4);
      for (let dy = 0; dy < 4; dy += 1) {
        const tone = dy < high ? "walkieLit" : dy === 0 ? "walkieDim" : "walkieGlass";
        dots.dot(4 + column, floor + 10 + 3 - dy, tone);
      }
    }
    for (let dy = 0; dy < 6; dy += 2) {
      for (let dx = 0; dx < 8; dx += 1) {
        dots.dot(4 + dx, floor + 16 + dy, (dx + dy / 2) % 2 ? "walkieHole" : "walkieMesh");
      }
    }
    dots.draw(term, area.x, top);
    fill(term, { x: area.x + 3, y: area.y + 1, width: 10, height: 3 }, "walkieGlass");
    print(term, area.x + 4, area.y + 1, frequency, "walkieLit", "walkieGlass");
    print(
      term,
      area.x + 4,
      area.y + 2,
      text.t(live ? "ui.walkie.linked" : "ui.walkie.noise"),
      "walkieDim",
      "walkieGlass",
    );
  }

  function drawTalk(term: Terminal, area: Rect, open: NonNullable<ReturnType<typeof talk>>): void {
    const { x, width } = area;
    const replies = open.choices.map((choice) => wrapText(say(choice), width - 7).slice(0, 2));
    const keys = text.t(open.choices.length ? "ui.walkie.keys" : "ui.walkie.keysListen");
    const bottom = area.y + area.height - 2;
    // Answers stand a row apart when there is room, close together when there is not.
    const tight = replies.reduce((total, lines) => total + lines.length, 0);
    const spaced = tight + Math.max(0, replies.length - 1);
    const gap = spaced <= 5 ? 1 : 0;
    const replyRows = gap ? spaced : tight;
    const room = Math.max(1, bottom - area.y - replyRows - (replyRows ? 1 : 0));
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
      print(term, x, area.y + row, line, tone, "walkieStrip", width),
    );
    let at = bottom - replyRows;
    replies.forEach((lines, index) => {
      const here = pointed === index;
      const row = { x, y: at, width, height: lines.length };
      answers.push({ area: row, index });
      if (here) {
        fill(term, row, "selection");
      }
      const paper = here ? "selection" : "walkieStrip";
      print(term, x + 2, at, String(index + 1), here ? "hero" : "dim", paper);
      lines.forEach((line, offset) =>
        print(term, x + 5, at + offset, line, here ? "hero" : "text", paper, width - 5),
      );
      if (here) {
        print(term, x, at, "›", "hero", "selection");
      }
      at += lines.length + gap;
    });
    if (pointed !== undefined && pointed >= replies.length) {
      pointed = undefined;
    }
    print(term, x, area.y + area.height - 1, keys, "dim", "walkieStrip", width);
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
