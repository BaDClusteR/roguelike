import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import { itemsOnFloor } from "../../sim/rules/items";
import type { ContentRegistry } from "../../sim/templates";
import { drawOldPaper, paperSeed } from "../old-paper";
import { scriptText } from "../script-text";
import type { Direction } from "../input/input";
import type { PdaButton } from "./pda-case";
import { createPdaView } from "./pda";
import type { CellPosition, GlassDamage } from "../terminal";
import { contains } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { print, printRight, wrapText } from "../widgets/text";
import type { Screen } from "./screen-stack";

export function createReadableScreen(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  submit: (command: Command) => ReturnType<Game["execute"]>,
): Screen {
  const interaction = game.state.core.interaction;
  const document = interaction?.kind === "readable" ? interaction.document : undefined;
  const template = document && content.traces?.documents[document.template];
  const pda =
    document && template?.media === "device"
      ? createPdaView(game, content, text, document, template)
      : undefined;
  const held = new Set<Direction | "close">();
  // The power key lights while the pointer holds it and closes the device on release.
  let power: { over: boolean; dragged: boolean } | undefined;
  let damage: GlassDamage | undefined;
  let buttons: PdaButton[] = [];
  const onPower = (cell: CellPosition) =>
    buttons.some((button) => button.action === "close" && contains(button, cell));
  const shut = () => submit({ type: "endInteraction", actor: game.state.core.playerId });
  // A note found lying about may go into the bag right from the reading.
  const lying = () => {
    const { core, location } = game.state;
    const position = location.entities[core.playerId]?.position;
    return interaction?.kind === "readable" && !interaction.from && position && document
      ? itemsOnFloor(location, position).find(({ readable }) => readable?.id === document.id)
      : undefined;
  };
  const takeIt = () => {
    const item = lying();
    if (item) {
      shut();
      submit({ type: "pickUp", actor: game.state.core.playerId, item: item.id });
    }
  };
  function hold(next: typeof power): void {
    power = next;
    if (power?.over) {
      held.add("close");
    } else {
      held.delete("close");
    }
  }
  let panel: Rect | undefined;
  let scroll: Rect | undefined;
  let offset = 0;
  let page = 1;
  let limit = 0;
  let close: Rect | undefined;
  let take: Rect | undefined;
  let scrollBar: ReturnType<typeof drawScrollbar>;
  return {
    transparent: true,
    get crt() {
      return panel ? { pda: panel, ...(damage && { damage }) } : false;
    },
    onCover() {
      held.clear();
      power = undefined;
    },
    onPress(cell) {
      if (cell) {
        hold(onPower(cell) ? { over: true, dragged: false } : undefined);
        return;
      }
      // An unmoved press is followed by a click, which closes the device itself.
      const released = power;
      hold(undefined);
      if (released?.dragged && released.over) {
        shut();
      }
    },
    onArrow(direction, pressed) {
      if (pressed) {
        held.add(direction);
      } else {
        held.delete(direction);
      }
    },
    onAction(action) {
      if (power && action.type === "pointer" && action.kind === "move" && action.dragFrom) {
        hold({ over: onPower(action.cell), dragged: true });
      }
      const click = action.type === "pointer" && action.kind === "click" ? action.cell : undefined;
      const button = click && buttons.find((rect) => contains(rect, click))?.action;
      if (action.type === "confirm" || (click && take && contains(take, click))) {
        takeIt();
        return;
      }
      if (
        action.type === "cancel" ||
        button === "close" ||
        (click && close && contains(close, click))
      ) {
        shut();
        return;
      }
      let shift = 0;
      if (button) {
        shift = { north: -1, south: 1, west: -page, east: page }[button];
      } else if (click && scroll && contains(scroll, click)) {
        shift = click.x === scroll.x ? -1 : 1;
      } else if (action.type === "scrollText") {
        shift = action.delta * (action.line ? 1 : page);
      } else if (action.type === "move") {
        shift = action.direction === "north" || action.direction === "west" ? -1 : 1;
      } else if (action.type === "pointer") {
        if (action.kind === "wheel") {
          if (!panel || contains(panel, action.cell)) {
            shift = action.delta;
          }
        } else if (action.kind === "click" || (action.kind === "move" && action.dragFrom)) {
          shift =
            scrollBar?.(action.cell, action.kind === "move" ? action.dragFrom : undefined) ?? 0;
        }
      }
      offset = Math.max(0, Math.min(limit, offset + shift));
    },
    render(term) {
      if (!document || !template || term.cols < 16 || term.rows < 7) {
        return;
      }
      if (pda) {
        ({ buttons, panel, offset, page, limit, scrollBar, close, scroll, damage, take } = pda(
          term,
          offset,
          held,
          !!lying(),
        ));
        return;
      }
      // A sheet of old paper over the dimmed map, and what is known of it beside the sheet.
      term.tint({ x: 0, y: 0, width: term.cols, height: term.rows }, [
        { color: "background", opacity: 0.84 },
      ]);
      const side = term.cols >= 60 ? Math.min(30, Math.floor(term.cols * 0.36)) : 0;
      const width = Math.max(14, Math.min(46, term.cols - side - 6));
      const sheetX = Math.max(1, Math.floor((term.cols - side - width) / 2));
      const inner = width - 6;
      const lines = template.pages.flatMap((textKey, index) => [
        ...(index ? [""] : []),
        ...wrapText(
          scriptText(text, content, game.state, { textKey, params: document.params }),
          inner,
        ),
      ]);
      const height = Math.min(term.rows - 4, Math.max(9, lines.length + 5));
      const sheet = {
        x: sheetX,
        y: Math.max(1, Math.floor((term.rows - height) / 2)),
        width,
        height,
      };
      page = height - 5;
      limit = Math.max(0, lines.length - page);
      offset = Math.min(offset, limit);
      drawOldPaper(term, sheet, paperSeed(document.id));
      const x = sheet.x + 3;
      const y = sheet.y + 2;
      lines.slice(offset, offset + page).forEach((line, row) => {
        [...line].forEach((ch, index) => term.letter(x + index, y + row, ch, "noteInk"));
        term.slant(x, y + row, [...line].length);
      });
      scrollBar = drawScrollbar(
        term,
        { x: sheet.x + width - 2, y },
        page,
        lines.length,
        offset,
        "noteInk",
        "noteAged",
        "notePaper",
      );
      const panelX = side ? sheet.x + width + 3 : sheet.x;
      const panelWidth = side ? term.cols - panelX - 2 : width;
      const title = text.t(template.title).toUpperCase();
      if (side) {
        print(term, panelX, sheet.y + 1, title, "hero", "background", panelWidth);
        print(
          term,
          panelX,
          sheet.y + 2,
          text.t("ui.readable.paper"),
          "dim",
          "background",
          panelWidth,
        );
        if (limit) {
          print(
            term,
            panelX,
            sheet.y + 4,
            text.t("ui.dialog.page", { from: offset + 1, to: offset + page, count: lines.length }),
            "dim",
            "background",
            panelWidth,
          );
        }
      }
      const footer = Math.min(term.rows - 1, sheet.y + height + (side ? -1 : 0));
      const closeLabel = text.t("ui.readable.putAway");
      const right = side ? panelX + [...closeLabel].length - 1 : sheet.x + width - 1;
      printRight(term, right, footer, closeLabel, "text", "background");
      close = {
        x: right - [...closeLabel].length + 1,
        y: footer,
        width: [...closeLabel].length,
        height: 1,
      };
      take = undefined;
      if (lying()) {
        const takeLabel = text.t("ui.readable.takePaper");
        const row = side ? footer - 1 : Math.max(0, sheet.y - 1);
        const takeRight = side ? panelX + [...takeLabel].length - 1 : right;
        printRight(term, takeRight, row, takeLabel, "text", "background");
        take = {
          x: takeRight - [...takeLabel].length + 1,
          y: row,
          width: [...takeLabel].length,
          height: 1,
        };
      }
    },
  };
}
