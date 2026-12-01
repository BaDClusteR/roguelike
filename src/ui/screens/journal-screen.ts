import type { Translator } from "../../i18n";
import type { Game } from "../../sim/game";
import type { QuestId } from "../../sim/quests/types";
import type { ContentRegistry } from "../../sim/templates";
import { formatGameDate } from "../game-time";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, highlightRow, titledFrame } from "../widgets/box";
import { print, printRight, wrapText } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

export function createJournalScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
): Screen {
  let all = false;
  let selected: QuestId | undefined;
  let first = 0;
  let offset = 0;
  let availableRows = 1;
  let lastOffset = 0;
  let list: Rect | undefined;
  let filter: Rect | undefined;
  let close: Rect | undefined;

  function quests() {
    return (Object.keys(game.state.core.quests ?? {}) as QuestId[])
      .flatMap((id) => {
        const quest = game.state.core.quests?.[id];
        const template = content.quests?.[id];
        return quest && template && (all || quest.status === "active")
          ? [{ id, quest, template }]
          : [];
      })
      .sort((a, b) => a.quest.startedAt - b.quest.startedAt);
  }

  function select(index: number): void {
    const items = quests();
    const next = Math.max(0, Math.min(items.length - 1, index));
    const row = items[next];
    if (selected !== row?.id) {
      selected = row?.id;
      offset = 0;
    }
    first = Math.min(next, Math.max(0, first, next - availableRows + 1));
    if (row && row.quest.read < row.quest.entries.length) {
      game.execute({ type: "readQuest", actor: game.state.core.playerId, quest: row.id });
    }
  }

  function scroll(delta: number): void {
    offset = Math.max(0, Math.min(lastOffset, offset + delta));
  }

  return {
    onEnter() {
      select(0);
    },
    onAction(action) {
      const items = quests();
      const current = items.findIndex(({ id }) => id === selected);
      const cell = action.type === "pointer" && action.kind === "click" ? action.cell : undefined;
      if (
        action.type === "cancel" ||
        action.type === "openJournal" ||
        (cell && close && contains(close, cell))
      ) {
        stack.pop();
      } else if (action.type === "cycleTarget" || (cell && filter && contains(filter, cell))) {
        all = !all;
        select(quests().findIndex(({ id }) => id === selected));
      } else if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          select(current + (action.direction === "north" ? -1 : 1));
        } else if (action.direction === "west" || action.direction === "east") {
          scroll(action.direction === "west" ? -1 : 1);
        }
      } else if (action.type === "scrollText") {
        scroll(action.delta * availableRows);
      } else if (cell && list && contains(list, cell) && items[first + cell.y - list.y]) {
        select(first + cell.y - list.y);
      } else if (action.type === "pointer" && action.kind === "wheel") {
        if (list && contains(list, action.cell)) {
          select(current + action.delta);
        } else {
          scroll(action.delta);
        }
      }
    },
    render(term: Terminal) {
      if (term.cols < 30 || term.rows < 8) {
        list = filter = close = undefined;
        return;
      }
      const items = quests();
      const chosen = items.find(({ id }) => id === selected);
      const footer = term.rows - 2;
      const gutter = 3;
      const split = Math.floor(term.cols * 0.42);
      availableRows = footer - 3;
      list = { x: gutter, y: 3, width: split - gutter, height: availableRows };
      const x = split + 2;
      const width = term.cols - x - gutter;
      titledFrame(
        term,
        { x: 0, y: 0, width: term.cols, height: term.rows },
        text.t("ui.journal.title"),
      );
      print(
        term,
        gutter,
        1,
        text.t(all ? "ui.journal.all" : "ui.journal.active"),
        "dim",
        undefined,
        list.width,
      );
      if (items.length === 0) {
        print(
          term,
          gutter,
          3,
          text.t("ui.journal.empty"),
          "dim",
          undefined,
          term.cols - 2 * gutter,
        );
      }
      const index = items.findIndex(({ id }) => id === selected);
      first = Math.max(0, Math.min(index, Math.max(first, index - availableRows + 1)));
      items.slice(first, first + availableRows).forEach(({ id, quest, template }, row) => {
        const y = row + list!.y;
        const active = id === selected;
        const unread = quest.read < quest.entries.length;
        const status = quest.status === "done" ? "+" : quest.status === "failed" ? "×" : " ";
        const marker = `${unread ? "*" : " "}${status}`;
        if (active) {
          highlightRow(term, gutter, y, list!.width);
        }
        print(
          term,
          gutter + 2,
          y,
          `${marker} ${text.t(template.nameKey)}`,
          unread ? "warn" : active ? "text" : "dim",
          active ? "selection" : undefined,
          list!.width - 2,
        );
      });
      if (chosen) {
        const status = chosen.quest.status;
        const statusColor = status === "failed" ? "warn" : "dim";
        print(term, x, 1, text.t(`ui.journal.status.${status}`), statusColor, undefined, width);
        const lines = chosen.quest.entries.flatMap(({ textKey, at }) => {
          const date = formatGameDate(at, content.calendar);
          return [
            { line: text.t("ui.journal.date", date), tone: "dim" as ColorId },
            ...wrapText(text.t(textKey), width).map((line) => ({ line, tone: "text" as ColorId })),
            { line: "", tone: "dim" as ColorId },
          ];
        });
        lastOffset = Math.max(0, lines.length - 1 - availableRows);
        scroll(0);
        lines.slice(offset, offset + availableRows).forEach(({ line, tone }, row) => {
          print(term, x, 3 + row, line, tone, undefined, width);
        });
        if (lastOffset > 0) {
          printRight(term, term.cols - gutter - 1, footer - 1, "PgUp / PgDn", "dim");
        }
      }
      const toggle = text.t(all ? "ui.journal.showActive" : "ui.journal.showAll");
      const end = text.t("ui.journal.close");
      filter = { x: gutter, y: footer, width: [...toggle].length, height: 1 };
      close = {
        x: term.cols - gutter - [...end].length,
        y: footer,
        width: [...end].length,
        height: 1,
      };
      print(term, filter.x, footer, toggle, "text", undefined, close.x - filter.x - 1);
      print(term, close.x, footer, end, "text");
    },
  };
}
