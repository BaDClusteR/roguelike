import type { Translator } from "../../i18n";
import type { Game } from "../../sim/game";
import type { TemplateId } from "../../sim/core/ids";
import { habitFlag } from "../../sim/rules/habits";
import type { QuestId } from "../../sim/quests/types";
import { creatureTemplate } from "../../sim/templates";
import type { ContentRegistry } from "../../sim/templates";
import { gameDateLabel } from "../game-time";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, highlightRow, titledFrame } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { print, printRight, wrapText } from "../widgets/text";
import { createNotebook } from "./notebook";
import type { AnimatePage } from "./notebook";
import type { Screen, ScreenStack } from "./screen-stack";

type Section = "quests" | "habits" | "findings" | "codes";

const titles: Readonly<Record<Section, string>> = {
  quests: "ui.journal.title",
  habits: "ui.journal.habits",
  findings: "ui.journal.findings",
  codes: "ui.notebook.title",
};
const switches: Readonly<Record<Section, string>> = {
  quests: "ui.journal.showQuests",
  habits: "ui.journal.showHabits",
  findings: "ui.journal.showFindings",
  codes: "ui.journal.showCodes",
};

export function createJournalScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  animatePage?: AnimatePage,
): Screen {
  let all = false;
  let section: Section = "quests";
  const notebook = createNotebook(game, content, text, animatePage);
  let selected: QuestId | undefined;
  let hovered: QuestId | undefined;
  let first = 0;
  let offset = 0;
  let availableRows = 1;
  let lastOffset = 0;
  let list: Rect | undefined;
  let filter: Rect | undefined;
  let tab: Rect | undefined;
  let close: Rect | undefined;
  let scrollClick: ReturnType<typeof drawScrollbar>;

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

  function following(): Section {
    const sections: Section[] = [
      "quests",
      "habits",
      ...(Object.keys(game.state.core.findings ?? {}).length ? (["findings"] as const) : []),
      ...(notebook.hasCodes() ? (["codes"] as const) : []),
    ];
    return sections[(sections.indexOf(section) + 1) % sections.length]!;
  }

  function scroll(delta: number): void {
    offset = Math.max(0, Math.min(lastOffset, offset + delta));
  }

  function habitNotes(width: number): { line: string; tone: ColorId }[] {
    const { flags, knownZones } = game.state.core;
    const ids = new Set([
      ...Object.keys(content.habits ?? {}),
      ...Object.keys(knownZones ?? {}),
    ] as TemplateId[]);
    const lines: { line: string; tone: ColorId }[] = [];
    for (const id of ids) {
      const template = creatureTemplate(content, id);
      if (!template?.nameKey) {
        continue;
      }
      const notes = Object.entries(content.habits?.[id] ?? {}).flatMap(([behavior, key]) =>
        flags?.[habitFlag(id, behavior)] ? [text.t(key)] : [],
      );
      for (const zone of knownZones?.[id] ?? []) {
        const body = template.body && content.bodies?.[template.body];
        const section = body?.find(({ id }) => id === zone);
        if (section?.weakness === "weak") {
          notes.push(text.t("ui.journal.weakPoint", { zone: section.nameKey }));
        }
      }
      if (notes.length) {
        lines.push({ line: text.t(template.nameKey), tone: "warn" });
        for (const note of notes) {
          lines.push(...wrapText(note, width).map((line) => ({ line, tone: "text" as const })));
        }
        lines.push({ line: "", tone: "text" });
      }
    }
    lines.pop();
    return lines.length ? lines : [{ line: text.t("ui.journal.empty"), tone: "dim" }];
  }

  function findingNotes(width: number): { line: string; tone: ColorId }[] {
    return Object.entries(game.state.core.findings ?? {}).flatMap(([id, progress]) => {
      const story = content.traces?.stories[id];
      if (!story) {
        return [];
      }
      return [
        { line: text.t(story.name), tone: "warn" as const },
        ...progress.entries.flatMap(({ fragment, at }) => {
          const entry = story.fragments.find(({ id }) => id === fragment);
          return entry
            ? [
                { line: gameDateLabel(text, at, content.calendar), tone: "dim" as const },
                ...wrapText(text.t(entry.entry), width).map((line) => ({
                  line,
                  tone: "text" as const,
                })),
              ]
            : [];
        }),
        { line: "", tone: "dim" as const },
      ];
    });
  }

  return {
    acceptsTab: true,
    onEnter() {
      select(0);
    },
    onExit() {
      notebook.stop();
    },
    onAction(action) {
      const items = quests();
      hovered =
        section === "quests" &&
        action.type === "pointer" &&
        action.kind === "move" &&
        !action.dragFrom &&
        list &&
        contains(list, action.cell)
          ? items[first + action.cell.y - list.y]?.id
          : undefined;
      const current = items.findIndex(({ id }) => id === selected);
      const cell = action.type === "pointer" && action.kind === "click" ? action.cell : undefined;
      const scrollDelta =
        action.type === "pointer" && action.kind === "move" && action.dragFrom
          ? scrollClick?.(action.cell, action.dragFrom)
          : cell && scrollClick?.(cell);
      if (
        action.type === "cancel" ||
        action.type === "openJournal" ||
        (cell && close && contains(close, cell))
      ) {
        stack.pop();
      } else if (action.type === "switchPanel" || (cell && tab && contains(tab, cell))) {
        section = following();
        offset = 0;
        notebook.stop();
        if (section === "codes") {
          notebook.enter();
        }
      } else if (section === "codes") {
        notebook.onAction(action);
      } else if (section !== "quests") {
        if (scrollDelta !== undefined) {
          scroll(scrollDelta);
        } else if (action.type === "move") {
          scroll(action.direction === "north" || action.direction === "west" ? -1 : 1);
        } else if (action.type === "scrollText") {
          scroll(action.delta * availableRows);
        } else if (action.type === "pointer" && action.kind === "wheel") {
          scroll(action.delta);
        }
      } else if (action.type === "cycleTarget" || (cell && filter && contains(filter, cell))) {
        all = !all;
        select(quests().findIndex(({ id }) => id === selected));
      } else if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          if (items.length) {
            select(
              (Math.max(0, current) + (action.direction === "north" ? -1 : 1) + items.length) %
                items.length,
            );
          }
        } else if (action.direction === "west" || action.direction === "east") {
          scroll(action.direction === "west" ? -1 : 1);
        }
      } else if (action.type === "scrollText") {
        scroll(action.delta * availableRows);
      } else if (scrollDelta !== undefined) {
        scroll(scrollDelta);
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
      scrollClick = undefined;
      if (term.cols < 30 || term.rows < 8) {
        list = filter = tab = close = undefined;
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
        text.t(titles[section]),
      );
      const tabLabel = text.t(switches[following()]);
      if (section === "codes") {
        notebook.render(term);
        const end = text.t("ui.journal.close");
        close = {
          x: term.cols - gutter - [...end].length,
          y: footer,
          width: [...end].length,
          height: 1,
        };
        tab = {
          x: close.x - 3 - [...tabLabel].length,
          y: footer,
          width: [...tabLabel].length,
          height: 1,
        };
        print(term, gutter, footer, text.t("ui.notebook.keys"), "dim");
        print(term, tab.x, footer, tabLabel, "text");
        print(term, close.x, footer, end, "text");
        return;
      }
      tab = {
        x: term.cols - gutter - [...tabLabel].length,
        y: footer - 1,
        width: [...tabLabel].length,
        height: 1,
      };
      print(term, tab.x, tab.y, tabLabel, "text");
      if (section !== "quests") {
        const page = term.cols - 2 * gutter;
        availableRows -= 1;
        const notes = section === "habits" ? habitNotes(page - 1) : findingNotes(page - 1);
        lastOffset = Math.max(0, notes.length - availableRows);
        scroll(0);
        notes.slice(offset, offset + availableRows).forEach(({ line, tone }, index) => {
          print(term, gutter, 2 + index, line, tone);
        });
        scrollClick = drawScrollbar(
          term,
          { x: term.cols - gutter - 1, y: 2 },
          availableRows,
          notes.length,
          offset,
          "text",
          "faint",
          "background",
        );
        const end = text.t("ui.journal.close");
        close = {
          x: term.cols - gutter - [...end].length,
          y: footer,
          width: [...end].length,
          height: 1,
        };
        print(term, close.x, close.y, end, "text");
        return;
      }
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
        const active = id === (hovered ?? selected);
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
          quest.status === "failed" ? "danger" : unread ? "warn" : active ? "text" : "dim",
          active ? "selection" : undefined,
          list!.width - 2,
        );
        if (quest.status !== "active") {
          term.strike(
            gutter + 5,
            y,
            Math.min(list!.width - 5, [...text.t(template.nameKey)].length),
          );
        }
      });
      if (chosen) {
        const status = chosen.quest.status;
        const statusColor = status === "failed" ? "warn" : "dim";
        print(term, x, 1, text.t(`ui.journal.status.${status}`), statusColor, undefined, width);
        const lines = chosen.quest.entries.flatMap(({ textKey, at }, index) => {
          const date = gameDateLabel(text, at, content.calendar, true);
          const tone: ColorId = index === chosen.quest.entries.length - 1 ? "text" : "dim";
          return [
            { line: date, tone: "dim" as ColorId },
            ...wrapText(text.t(textKey), width - 1).map((line) => ({ line, tone })),
            { line: "", tone: "dim" as ColorId },
          ];
        });
        lines.pop();
        lastOffset = Math.max(0, lines.length - availableRows);
        scroll(0);
        lines.slice(offset, offset + availableRows).forEach(({ line, tone }, row) => {
          print(term, x, 3 + row, line, tone, undefined, width - 1);
        });
        scrollClick = drawScrollbar(
          term,
          { x: x + width - 1, y: 3 },
          availableRows,
          lines.length,
          offset,
          "text",
          "faint",
          "background",
        );
        if (lastOffset > 0) {
          printRight(term, split - 1, footer - 1, "PgUp / PgDn", "dim");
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
