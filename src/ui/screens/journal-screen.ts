import type { Translator } from "../../i18n";
import type { TemplateId } from "../../sim/core/ids";
import type { Game } from "../../sim/game";
import type { EntryMark, QuestId } from "../../sim/quests/types";
import { habitFlag } from "../../sim/rules/habits";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import { drawBookTabs, drawCover, drawFolio, drawLeaf, layBook } from "../book";
import { gameDateLabel } from "../game-time";
import { writeByHand } from "../notebook-paper";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, titledFrame } from "../widgets/box";
import { drawPicture, pictureSize } from "../widgets/picture";
import { print, wrapText } from "../widgets/text";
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
const tabLabels: Readonly<Record<Section, string>> = {
  quests: "ui.journal.quests",
  habits: "ui.journal.habits",
  findings: "ui.journal.findings",
  codes: "ui.journal.codes",
};
const headings = {
  quests: "ui.journal.quests",
  habits: "ui.journal.met",
  findings: "ui.journal.findings",
} as const;

/** Rows of a page before its first line and after the last one. */
const TOP = 3;
const BOTTOM = 2;
const SKETCH_HEIGHT = 24;
/** Something the Courier has written down. */
interface Note {
  readonly words: string;
  readonly date?: string;
  /** What has to be done gets a frame, and is crossed out later. */
  readonly goal?: boolean;
  readonly mark?: EntryMark | undefined;
  readonly ink?: ColorId;
  readonly bullet?: boolean;
}

/** A line of the left page. Its notes are on the right one. */
interface Topic {
  readonly id: string;
  readonly title: string;
  readonly under?: string;
  readonly group?: string;
  readonly mark?: EntryMark;
  readonly fresh?: boolean;
  readonly glyph?: string;
  readonly sketch?: readonly string[] | undefined;
  readonly notes: readonly Note[];
}

interface Placed extends Omit<Note, "words"> {
  readonly lines: readonly string[];
  readonly at: number;
}

export function createJournalScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  animatePage?: AnimatePage,
): Screen {
  let section: Section = "quests";
  const notebook = createNotebook(game, content, text, animatePage);
  // Quests with something new in them when the book was opened.
  const fresh = new Set<string>();
  let selected: string | undefined;
  let hovered: string | undefined;
  // The last page is shown until the leaves are turned.
  let page: number | undefined;
  let pageCount = 1;
  let first = 0;
  let rows: { id: string; rect: Rect }[] = [];
  let tabs: { section: Section; rect: Rect }[] = [];
  let right: Rect | undefined;
  let next: Rect | undefined;
  let close: Rect | undefined;

  function quests(): Topic[] {
    const open: (Topic & { at: number })[] = [];
    for (const [key, quest] of Object.entries(game.state.core.quests ?? {})) {
      const id = key as QuestId;
      const template = content.quests?.[id];
      if (!quest || !template) {
        continue;
      }
      const { status } = quest;
      const goals = new Set(Object.values(template.stages).map(({ textKey }) => textKey));
      const outcomes = new Set(
        Object.values(template.outcomes ?? {}).map((outcome) => outcome?.textKey),
      );
      const at = status === "active" ? quest.startedAt : (quest.entries.at(-1)?.at ?? 0);
      open.push({
        id,
        at: quest.startedAt,
        title: text.t(template.nameKey),
        under: text.t(`ui.journal.since.${status}`, {
          date: gameDateLabel(text, at, content.calendar),
        }),
        group: status === "active" ? "ui.journal.status.active" : "ui.journal.closed",
        ...(status !== "active" && { mark: status }),
        fresh: fresh.has(id),
        notes: quest.entries.map(({ textKey, at, mark }) => ({
          words: text.t(textKey),
          date: gameDateLabel(text, at, content.calendar),
          goal: (goals.has(textKey) && !outcomes.has(textKey)) || !!mark,
          mark,
        })),
      });
    }
    const closed = ({ mark }: Topic) => (mark ? 1 : 0);
    return open.sort((a, b) => closed(a) - closed(b) || a.at - b.at);
  }

  function habits(): Topic[] {
    const { flags, knownZones } = game.state.core;
    const ids = new Set([
      ...Object.keys(content.habits ?? {}),
      ...Object.keys(knownZones ?? {}),
    ] as TemplateId[]);
    return [...ids].flatMap((id): Topic[] => {
      const template = creatureTemplate(content, id);
      if (!template?.nameKey) {
        return [];
      }
      const notes: Note[] = Object.entries(content.habits?.[id] ?? {}).flatMap(([behavior, key]) =>
        flags?.[habitFlag(id, behavior)] ? [{ words: text.t(key), bullet: true }] : [],
      );
      const body = template.body && content.bodies?.[template.body];
      for (const zone of knownZones?.[id] ?? []) {
        const part = body?.find(({ id }) => id === zone);
        if (part?.weakness === "weak") {
          const words = text.t("ui.journal.weakPoint", { zone: part.nameKey });
          notes.push({ words, bullet: true, ink: "bookRed" });
        }
      }
      const picture = content.looks?.creatures[id]?.picture;
      return notes.length
        ? [
            {
              id,
              title: text.t(template.nameKey),
              ...(template.glyph && { glyph: template.glyph.ch }),
              sketch: picture ? content.looks?.pictures[picture] : undefined,
              notes,
            },
          ]
        : [];
    });
  }

  function findings(): Topic[] {
    return Object.entries(game.state.core.findings ?? {}).flatMap(([id, progress]): Topic[] => {
      const story = content.traces?.stories[id];
      return story
        ? [
            {
              id,
              title: text.t(story.name),
              notes: progress.entries.flatMap(({ fragment, at }): Note[] => {
                const entry = story.fragments.find(({ id }) => id === fragment);
                return entry
                  ? [
                      {
                        words: text.t(entry.entry),
                        date: gameDateLabel(text, at, content.calendar),
                      },
                    ]
                  : [];
              }),
            },
          ]
        : [];
    });
  }

  function topics(): Topic[] {
    return section === "quests" ? quests() : section === "habits" ? habits() : findings();
  }

  function sections(): Section[] {
    return [
      "quests",
      "habits",
      ...(Object.keys(game.state.core.findings ?? {}).length ? (["findings"] as const) : []),
      ...(notebook.hasCodes() ? (["codes"] as const) : []),
    ];
  }

  function select(id: string | undefined): void {
    if (id !== selected) {
      page = undefined;
    }
    selected = id;
    const quest = section === "quests" && id ? game.state.core.quests?.[id as QuestId] : undefined;
    if (quest && quest.read < quest.entries.length) {
      game.execute({
        type: "readQuest",
        actor: game.state.core.playerId,
        quest: id as QuestId,
      });
    }
  }

  function choose(delta: number): void {
    const list = topics();
    if (list.length) {
      const index = Math.max(
        0,
        list.findIndex(({ id }) => id === selected),
      );
      select(list[(index + delta + list.length) % list.length]!.id);
    }
  }

  function open(to: Section): void {
    notebook.stop();
    section = to;
    hovered = undefined;
    first = 0;
    selected = undefined;
    if (to === "codes") {
      notebook.enter();
      return;
    }
    const list = topics();
    select((list.find((topic) => topic.fresh && !topic.mark) ?? list[0])?.id);
  }

  function turn(delta: number): void {
    page = Math.max(0, Math.min(pageCount - 1, (page ?? pageCount - 1) + delta));
  }

  /** Notes cut into pages. One that is longer than a page goes on over the leaf. */
  function paginate(notes: readonly Note[], width: number, height: number): Placed[][] {
    const pages: Placed[][] = [[]];
    let at = 0;
    for (const { words, ...note } of notes) {
      const room = Math.max(1, height - (note.date ? 1 : 0));
      const lines = wrapText(words, width - (note.bullet ? 2 : 0));
      for (let from = 0; from < lines.length; from += room) {
        const part = lines.slice(from, from + room);
        const { date, ...rest } = note;
        const size = part.length + (date && !from ? 1 : 0);
        if (at > 0 && at + size > height) {
          pages.push([]);
          at = 0;
        }
        pages.at(-1)!.push({
          ...rest,
          ...(date && !from && { date }),
          ...(note.bullet && { bullet: !from }),
          lines: part,
          at,
        });
        at += size + 1;
      }
    }
    return pages;
  }

  function drawList(term: Terminal, area: Rect, list: readonly Topic[]): void {
    const { x, y, width, height } = area;
    underline(term, x + 3, y + 1, text.t(headings[section as keyof typeof headings]), width - 6);
    if (!list.length) {
      writeByHand(term, x + 4, y + TOP, text.t("ui.journal.empty"), "bookFaded", width - 6);
      return;
    }
    const room = height - TOP - BOTTOM;
    const indent = list.some(({ glyph }) => glyph) ? 6 : 4;
    const blocks = list.map((topic, index) => {
      const heading = topic.group !== list[index - 1]?.group ? topic.group : undefined;
      const lines = wrapText(topic.title, width - indent - 3);
      const size = (heading ? 2 : 0) + lines.length + (topic.under ? 1 : 0);
      return { topic, heading, lines, size };
    });
    // Short lists breathe, long ones stand close.
    const total = blocks.reduce((sum, { size }) => sum + size + 1, -1);
    const gap = total <= room || blocks.some(({ topic }) => topic.under) ? 1 : 0;
    const chosen = Math.max(
      0,
      list.findIndex(({ id }) => id === selected),
    );
    const span = (from: number, to: number) =>
      blocks.slice(from, to + 1).reduce((sum, { size }) => sum + size + gap, -gap);
    first = Math.min(first, chosen);
    while (first < chosen && span(first, chosen) > room) {
      first += 1;
    }
    while (first > 0 && span(first - 1, blocks.length - 1) <= room) {
      first -= 1;
    }
    let row = y + TOP;
    let shown = first;
    for (const { topic, heading, lines, size } of blocks.slice(first)) {
      if (shown > first && row + size > y + TOP + room) {
        break;
      }
      shown += 1;
      let line = row;
      if (heading) {
        writeByHand(term, x + 3, line, text.t(heading), "bookMargin", width - 5);
        line += 2;
      }
      const here = topic.id === selected;
      if (here) {
        writeByHand(term, x + 2, line, "→", "bookRed");
      }
      if (topic.glyph) {
        term.letter(x + 4, line, topic.glyph, "bookInk");
      }
      const start = line;
      let end = x;
      for (const part of lines) {
        end = writeByHand(term, x + indent, line, part, "bookInk");
        if (topic.mark) {
          term.strike(x + indent, line, [...part].length, pen(topic.mark));
        } else if (here || topic.id === hovered) {
          penLine(term, x + indent, line, [...part].length, here ? "bookRed" : "bookFaded");
        }
        line += 1;
      }
      const news = text.t("ui.journal.new");
      if (topic.fresh && end + 2 + [...news].length < x + width) {
        writeByHand(term, end + 2, line - 1, news, "bookRed");
      }
      if (topic.under) {
        writeByHand(term, x + indent, line, topic.under, "bookFaded", width - indent - 2);
        line += 1;
      }
      rows.push({
        id: topic.id,
        rect: { x: x + 1, y: start, width: width - 2, height: line - start },
      });
      row += size + gap;
    }
    if (first > 0) {
      term.letter(x + width - 6, y + 1, "↑", "bookMargin");
    }
    if (shown < list.length) {
      term.letter(x + width - 6, y + height - 1, "↓", "bookMargin");
    }
  }

  function drawNotes(term: Terminal, area: Rect, topic: Topic): void {
    const { x, y, width, height } = area;
    underline(term, x + 4, y + 1, topic.title, width - 8);
    const sketch =
      term.supportsHalfBlocks && height >= SKETCH_HEIGHT && topic.sketch?.length
        ? topic.sketch
        : undefined;
    const top = TOP + (sketch ? pictureSize(sketch).height + 1 : 0);
    const pages = paginate(topic.notes, width - 9, height - top - BOTTOM);
    pageCount = pages.length;
    const shown = Math.min(page ?? pageCount - 1, pageCount - 1);
    if (sketch) {
      const size = pictureSize(sketch);
      drawPicture(
        term,
        x + Math.floor((width - size.width) / 2),
        y + TOP,
        sketch,
        inked(sketch),
        "bookPaper",
      );
    }
    for (const note of pages[shown] ?? []) {
      let row = y + top + note.at;
      if (note.date) {
        writeByHand(term, x + 4, row, note.date, "bookFaded", width - 6);
        row += 1;
      }
      const left = x + (note.bullet === undefined ? 5 : 6);
      if (note.bullet) {
        term.letter(x + 4, row, "•", note.ink ?? "bookInk");
      }
      if (note.goal) {
        const longest = Math.max(...note.lines.map((line) => [...line].length));
        drawPenFrame(term, { x: left - 1, y: row, width: longest + 2, height: note.lines.length });
      }
      note.lines.forEach((line, index) => {
        writeByHand(term, left, row + index, line, note.ink ?? "bookInk");
        if (note.mark) {
          term.strike(left, row + index, [...line].length, pen(note.mark));
        }
      });
    }
    if (pageCount > 1) {
      drawFolio(term, area, false, shown + 1);
      if (shown > 0) {
        term.letter(x + 5, y + height - 1, "←", "bookMargin");
      }
      if (shown < pageCount - 1) {
        term.letter(x + width - 7, y + height - 1, "→", "bookMargin");
      }
    }
  }

  return {
    acceptsTab: true,
    onEnter() {
      for (const [id, quest] of Object.entries(game.state.core.quests ?? {})) {
        if (quest && quest.read < quest.entries.length) {
          fresh.add(id);
        }
      }
      open("quests");
    },
    onExit() {
      notebook.stop();
    },
    onAction(action) {
      const cell = action.type === "pointer" && action.kind === "click" ? action.cell : undefined;
      const tab = cell && tabs.find(({ rect }) => contains(rect, cell));
      if (
        action.type === "cancel" ||
        action.type === "openJournal" ||
        (cell && close && contains(close, cell))
      ) {
        stack.pop();
      } else if (tab) {
        open(tab.section);
      } else if (action.type === "switchPanel" || (cell && next && contains(next, cell))) {
        const all = sections();
        open(all[(all.indexOf(section) + 1) % all.length]!);
      } else if (section === "codes") {
        notebook.onAction(action);
      } else if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          choose(action.direction === "north" ? -1 : 1);
        } else if (action.direction === "west" || action.direction === "east") {
          turn(action.direction === "west" ? -1 : 1);
        }
      } else if (action.type === "scrollText") {
        turn(action.delta);
      } else if (action.type === "pointer" && action.kind === "leave") {
        hovered = undefined;
      } else if (action.type === "pointer") {
        const at = rows.find(({ rect }) => contains(rect, action.cell))?.id;
        const onNotes = !!right && contains(right, action.cell);
        if (action.kind === "move") {
          hovered = at;
        } else if (action.kind === "wheel") {
          if (onNotes) {
            turn(action.delta);
          } else {
            choose(action.delta);
          }
        } else if (at) {
          select(at);
        } else if (onNotes && right) {
          turn(action.cell.x < right.x + right.width / 2 ? -1 : 1);
        }
      }
    },
    render(term: Terminal) {
      rows = [];
      tabs = [];
      right = next = close = undefined;
      if (term.cols < 50 || term.rows < 14) {
        return;
      }
      titledFrame(
        term,
        { x: 0, y: 0, width: term.cols, height: term.rows },
        text.t(titles[section]),
      );
      const book = layBook(term, section === "codes");
      const all = sections();
      if (section === "codes") {
        notebook.render(term);
      } else {
        const list = topics();
        const chosen = list.find(({ id }) => id === selected);
        drawCover(term, book);
        drawLeaf(term, book.pages[0], true);
        drawLeaf(term, book.pages[1], false);
        drawList(term, book.pages[0], list);
        pageCount = 1;
        right = book.pages[1];
        if (chosen) {
          drawNotes(term, right, chosen);
        }
      }
      drawBookTabs(
        term,
        book,
        all.map((id) => text.t(tabLabels[id]).toUpperCase()),
        all.indexOf(section),
      ).forEach((rect, index) => tabs.push({ section: all[index]!, rect }));

      const footer = term.rows - 2;
      const keys = text.t(section === "codes" ? "ui.notebook.keys" : "ui.journal.keys");
      const end = text.t("ui.journal.close");
      const tab = text.t("ui.journal.next");
      const size = (value: string) => [...value].length;
      close = { x: term.cols - 3 - size(end), y: footer, width: size(end), height: 1 };
      next = { x: close.x - 3 - size(tab), y: footer, width: size(tab), height: 1 };
      print(term, 3, footer, keys, "dim", undefined, next.x - 5);
      print(term, next.x, footer, tab, "text");
      print(term, close.x, footer, end, "text");
    },
  };
}

function pen(mark: EntryMark): ColorId {
  return mark === "failed" ? "bookRed" : "bookInk";
}

function penLine(term: Terminal, x: number, y: number, width: number, color: ColorId): void {
  term.tint({ x, y, width, height: 1 }, [
    { color, opacity: 0.8, backgroundOnly: true, band: [0.9, 0.97] },
  ]);
}

function underline(term: Terminal, x: number, y: number, words: string, width: number): void {
  const end = writeByHand(term, x, y, words, "bookInk", width);
  penLine(term, x - 1, y, end - x + 2, "bookInk");
}

/** A frame drawn by hand around a few lines: it takes no rows of its own. */
function drawPenFrame(term: Terminal, { x, y, width, height }: Rect): void {
  const line = { color: "bookMargin", opacity: 0.85, backgroundOnly: true } as const;
  // The strokes run a little past the corners.
  for (const row of [y - 1, y + height - 1]) {
    term.tint({ x: x - 1, y: row, width: width + 2, height: 1 }, [{ ...line, band: [0.93, 1] }]);
  }
  for (let row = y; row < y + height; row += 1) {
    term.letter(x - 1, row, "│", "bookMargin");
    term.letter(x + width, row, "│", "bookMargin");
  }
}

/** A picture as a sketch: its main color is a light hatching, everything else is drawn in ink. */
function inked(sketch: readonly string[]): Record<string, ColorId> {
  const counts = new Map<string, number>();
  for (const letter of sketch.join("").replaceAll(".", "")) {
    counts.set(letter, (counts.get(letter) ?? 0) + 1);
  }
  const main = Math.max(...counts.values());
  return Object.fromEntries(
    [...counts].map(([letter, count]) => [letter, count === main ? "bookFaded" : "bookInk"]),
  );
}
