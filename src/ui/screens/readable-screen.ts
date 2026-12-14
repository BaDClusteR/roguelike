import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import type { ContentRegistry } from "../../sim/templates";
import { scriptText } from "../script-text";
import { createPdaView } from "./pda";
import { contains, fill, titledFrame } from "../widgets/box";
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
  let scroll: Rect | undefined;
  let offset = 0;
  let page = 1;
  let limit = 0;
  let close: Rect | undefined;
  let scrollBar: ReturnType<typeof drawScrollbar>;
  return {
    crt: pda ? "pda" : false,
    onAction(action) {
      const click = action.type === "pointer" && action.kind === "click" ? action.cell : undefined;
      if (action.type === "cancel" || (click && close && contains(close, click))) {
        submit({ type: "endInteraction", actor: game.state.core.playerId });
        return;
      }
      let shift = 0;
      if (click && scroll && contains(scroll, click)) {
        shift = click.x === scroll.x ? -1 : 1;
      } else if (action.type === "scrollText") {
        shift = action.delta * (action.line ? 1 : page);
      } else if (action.type === "move") {
        shift = action.direction === "north" || action.direction === "west" ? -1 : 1;
      } else if (action.type === "pointer") {
        if (action.kind === "wheel") {
          shift = action.delta;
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
        ({ offset, page, limit, scrollBar, close, scroll } = pda(term, offset));
        return;
      }
      const rect = { x: 0, y: 0, width: term.cols, height: term.rows };
      const bg = "background";
      const fg = "text";
      const dim = "dim";
      fill(term, rect, bg);
      titledFrame(term, rect, text.t(template.title), text.t("ui.readable.paper"), fg);
      const x = 3;
      const y = 2;
      const width = term.cols - x * 2;
      page = term.rows - 5;
      const lines = template.pages.flatMap((textKey, index) => [
        ...(index ? [""] : []),
        ...wrapText(
          scriptText(text, content, game.state, { textKey, params: document.params }),
          width - 1,
        ),
      ]);
      limit = Math.max(0, lines.length - page);
      offset = Math.min(offset, limit);
      lines
        .slice(offset, offset + page)
        .forEach((line, row) => print(term, x, y + row, line, fg, bg, width - 1));
      scrollBar = drawScrollbar(term, { x: x + width, y }, page, lines.length, offset, fg, dim, bg);
      const footer = term.rows - 2;
      const closeLabel = text.t("ui.dialog.close");
      const right = term.cols - 3;
      printRight(term, right, footer, closeLabel, fg, bg);
      close = {
        x: right - [...closeLabel].length + 1,
        y: footer,
        width: [...closeLabel].length,
        height: 1,
      };
      if (limit) {
        print(
          term,
          x,
          footer,
          text.t("ui.dialog.page", { from: offset + 1, to: offset + page, count: lines.length }),
          dim,
          bg,
        );
      }
    },
  };
}
