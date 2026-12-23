import type { Translator } from "../../i18n";
import type { TemplateId } from "../../sim/core/ids";
import type { Game } from "../../sim/game";
import type { EntryMark, QuestId } from "../../sim/quests/types";
import { habitFlag } from "../../sim/rules/habits";
import { caughtStations } from "../../sim/rules/radio";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import type { Face, PersonId } from "../../sim/templates";
import { sketchHeads } from "../../content/looks/faces";
import { faceTones } from "../portraits";
import { drawBookTabs, drawCover, drawFolio, drawLeaf, layBook } from "../book";
import { gameDateLabel } from "../game-time";
import { stationFrequency } from "../radio-words";
import { penLine, writeByHand } from "../notebook-paper";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill, titledFrame } from "../widgets/box";
import { drawPicture, pictureSize } from "../widgets/picture";
import { print, wrapText } from "../widgets/text";
import { createNotebook } from "./notebook";
import type { AnimatePage } from "./notebook";
import type { Screen, ScreenStack } from "./screen-stack";

type Section = "quests" | "habits" | "people" | "findings" | "radio" | "codes";

const titles: Readonly<Record<Section, string>> = {
  quests: "ui.journal.title",
  habits: "ui.journal.habits",
  people: "ui.journal.people",
  findings: "ui.journal.findings",
  radio: "ui.journal.radio",
  codes: "ui.notebook.title",
};
const tabLabels: Readonly<Record<Section, string>> = {
  quests: "ui.journal.quests",
  habits: "ui.journal.habits",
  people: "ui.journal.people",
  findings: "ui.journal.findings",
  radio: "ui.journal.radio",
  codes: "ui.journal.codes",
};
const headings = {
  quests: "ui.journal.quests",
  habits: "ui.journal.met",
  people: "ui.journal.people",
  findings: "ui.journal.findings",
} as const;

/** Rows of a page before its first line and after the last one. */
const TOP = 3;
const BOTTOM = 2;
/** The leaf with a person's head: cells wide and rows high. */
const LEAF_COLUMNS = 16;
const LEAF_ROWS = 9;
/** The narrowest column of words that still runs beside a picture. */
const MIN_BESIDE = 14;
/** Empty rows under a station: room to write more about it later. */
const RADIO_GAP = 4;
/** Something the Courier has written down. */
interface Note {
  readonly words: string;
  readonly date?: string;
  /** A goal that is done or failed is crossed out. */
  readonly mark?: EntryMark | undefined;
  readonly ink?: ColorId;
  readonly bullet?: boolean;
  /** A figure written after the words in red: how many of them the Courier has killed. */
  readonly figure?: string;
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
  /** A person: their head drawn on a leaf taped into the book. */
  readonly face?: Face;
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
      const killed = game.state.core.statistics.kills[id] ?? 0;
      if (notes.length && killed) {
        notes.unshift({ words: text.t("ui.journal.killed"), figure: String(killed) });
      }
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
    return section === "quests"
      ? quests()
      : section === "habits"
        ? habits()
        : section === "people"
          ? people()
          : section === "findings"
            ? findings()
            : [];
  }

  /** People the Courier knows something about, by the places where they live. */
  function people(): Topic[] {
    const known = game.state.core.people ?? {};
    const list = Object.entries(known).flatMap(([id, facts]): Topic[] => {
      const person = content.people?.[id as PersonId];
      return person && facts.length
        ? [
            {
              id,
              title: text.t(person.nameKey),
              under: text.t(person.jobKey),
              group: person.placeKey,
              ...(person.face && { face: person.face }),
              notes: facts.flatMap((fact): Note[] => {
                const entry = person.facts[fact];
                return entry
                  ? [
                      {
                        words: text.t(entry.textKey),
                        ...(entry.psi && { ink: "bookPsi" as const }),
                      },
                    ]
                  : [];
              }),
            },
          ]
        : [];
    });
    return list.sort((a, b) => text.t(a.group!).localeCompare(text.t(b.group!)));
  }

  const stations = () => caughtStations(content, game.state.core);

  /** Every station the Courier came upon, two leaves at a time, with room left under each. */
  function drawStations(term: Terminal, pages: readonly [Rect, Rect]): void {
    const heard = new Set(game.state.core.radio?.heard ?? []);
    const list = stations();
    const block = 2 + RADIO_GAP;
    const perPage = Math.max(1, Math.floor((pages[0].height - TOP - BOTTOM + RADIO_GAP) / block));
    pageCount = Math.max(1, Math.ceil(list.length / (perPage * 2)));
    const spread = Math.min(page ?? pageCount - 1, pageCount - 1);
    underline(term, pages[0].x + 3, pages[0].y + 1, text.t("ui.journal.radio.heading"), 30);
    pages.forEach((area, side) => {
      const from = (spread * 2 + side) * perPage;
      list.slice(from, from + perPage).forEach((station, index) => {
        const { x, width } = area;
        const y = area.y + TOP + index * block;
        const band = content.radio?.bands.find(({ id }) => id === station.band);
        const tune = stationFrequency(text, band, station);
        const known = heard.has(station.id);
        const head = `${text.t(`ui.radio.${station.band}`)} ${tune}`;
        const end = writeByHand(term, x + 4, y, head, "bookInk", width - 6);
        writeByHand(
          term,
          end + 2,
          y,
          known ? text.t(station.nameKey) : "???",
          known ? "bookInk" : "bookRed",
          x + width - end - 4,
        );
        writeByHand(
          term,
          x + 5,
          y + 1,
          text.t(known ? station.noteKey : "ui.journal.radio.unknown"),
          "bookFaded",
          width - 8,
        );
      });
    });
    if (!list.length) {
      writeByHand(term, pages[0].x + 4, pages[0].y + TOP, text.t("ui.journal.empty"), "bookFaded");
    }
    if (pageCount > 1) {
      drawFolio(term, pages[1], false, spread + 1);
    }
  }

  function sections(): Section[] {
    return [
      "quests",
      "habits",
      ...(people().length ? (["people"] as const) : []),
      ...(Object.keys(game.state.core.findings ?? {}).length ? (["findings"] as const) : []),
      ...(stations().length ? (["radio"] as const) : []),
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
    page = undefined;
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

  /**
   * Notes cut into pages. One that is longer than a page goes on over the leaf. While a picture
   * stands beside them on the first page, the lines are shorter and run round it.
   */
  function paginate(
    notes: readonly Note[],
    width: number,
    height: number,
    beside?: { readonly width: number; readonly rows: number },
    skip = 0,
  ): Placed[][] {
    const pages: Placed[][] = [[]];
    let at = skip;
    const widthAt = (row: number) =>
      beside && pages.length === 1 && row < beside.rows ? beside.width : width;
    // Lays the words line by line from a row on, as far as the page lets them.
    const flow = (words: string, row: number, indent: number) => {
      const lines: string[] = [];
      let rest = words;
      while (rest && row + lines.length < height) {
        const room = Math.max(4, widthAt(row + lines.length) - indent);
        const line = wrapText(rest, room)[0] ?? rest;
        lines.push(line);
        rest = rest.slice(line.length).trimStart();
      }
      return { lines, rest };
    };
    for (const { words, date, ...note } of notes) {
      const indent = (note.bullet ? 2 : 0) + (note.figure ? note.figure.length + 1 : 0);
      let left = words;
      let first = true;
      while (left) {
        const dated = date && first ? 1 : 0;
        let laid = flow(left, at + dated, indent);
        // A note that does not fit what is left of a page starts on the next one.
        if (at > 0 && laid.rest) {
          pages.push([]);
          at = 0;
          laid = flow(left, dated, indent);
        }
        if (!laid.lines.length) {
          break;
        }
        pages.at(-1)!.push({
          ...note,
          ...(dated && { date }),
          ...(note.bullet && { bullet: first }),
          ...(note.figure && first && { figure: note.figure }),
          lines: laid.lines,
          at,
        });
        at += dated + laid.lines.length + 1;
        left = laid.rest;
        first = false;
        if (left) {
          pages.push([]);
          at = 0;
        }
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
    // A person's head or a creature's sketch on a leaf taped to the right; the words run round it.
    const sketch = term.supportsHalfBlocks && topic.sketch?.length ? topic.sketch : undefined;
    const drawn = sketch ? pictureSize(sketch) : undefined;
    const leafSize = topic.face
      ? { width: LEAF_COLUMNS, height: LEAF_ROWS }
      : drawn
        ? { width: drawn.width + 2, height: drawn.height + 1 }
        : undefined;
    const leafX = leafSize ? x + width - leafSize.width - 4 : x + width;
    const besideWidth = leafX - x - 7;
    const room = height - TOP - BOTTOM;
    // On a narrow page the leaf goes above the words instead, if the page is tall enough.
    const beside = !!leafSize && besideWidth >= MIN_BESIDE && room >= leafSize.height + 1;
    const above = !!leafSize && !beside && room >= leafSize.height + 6;
    const leaf = beside || above ? leafSize : undefined;
    const leafLeft = above && leafSize ? x + Math.floor((width - leafSize.width) / 2) : leafX;
    // Under the name of a person stands who they are; a quest has its dates on the left page.
    if (topic.under && leaf) {
      writeByHand(
        term,
        x + 4,
        y + 2,
        topic.under,
        "bookFaded",
        (beside ? leafX - 2 : x + width - 4) - x - 4,
      );
    }
    // The words keep a blank line under who the person is, as under a heading.
    const top = TOP + (topic.under && leaf ? 1 : 0);
    const pages = paginate(
      topic.notes,
      width - 9,
      height - top - BOTTOM,
      beside && leaf ? { width: besideWidth, rows: leaf.height + TOP + 1 - top } : undefined,
      above && leaf ? leaf.height + TOP + 2 - top : 0,
    );
    pageCount = pages.length;
    const shown = Math.min(page ?? pageCount - 1, pageCount - 1);
    if (leaf && shown === 0) {
      drawTapedLeaf(term, leafLeft, y + TOP, leaf, (inside) => {
        if (topic.face) {
          drawFace(term, inside, topic.face);
        } else if (sketch && drawn) {
          drawPicture(
            term,
            inside.x + Math.floor((inside.width - drawn.width) / 2),
            inside.y + inside.height - drawn.height,
            sketch,
            inked(sketch),
            "sketchLeaf",
          );
        }
      });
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
      note.lines.forEach((line, index) => {
        const end = writeByHand(term, left, row + index, line, note.ink ?? "bookInk");
        if (note.figure && index === 0) {
          writeByHand(term, end + 1, row, note.figure, "bookRed");
        }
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
        const step = action.type === "switchPanel" && action.back ? all.length - 1 : 1;
        open(all[(all.indexOf(section) + step) % all.length]!);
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
      } else if (section === "radio") {
        drawCover(term, book);
        drawLeaf(term, book.pages[0], true);
        drawLeaf(term, book.pages[1], false);
        drawStations(term, [book.pages[0], book.pages[1]]);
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
      const keys = text.t(
        section === "codes"
          ? "ui.notebook.keys"
          : section === "radio"
            ? "ui.journal.radio.keys"
            : "ui.journal.keys",
      );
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

function underline(term: Terminal, x: number, y: number, words: string, width: number): void {
  const end = writeByHand(term, x, y, words, "bookInk", width);
  penLine(term, x - 1, y, end - x + 2, "bookInk");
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

/** A leaf of its own, held in the book by a strip of tape, with a pencil drawing on it. */
function drawTapedLeaf(
  term: Terminal,
  x: number,
  y: number,
  size: { readonly width: number; readonly height: number },
  draw: (inside: Rect) => void,
): void {
  const { width, height } = size;
  fill(term, { x, y, width, height }, "sketchLeaf");
  // The leaf is a little askew: its lower right corner peeks out.
  term.tint({ x: x + width, y: y + 1, width: 1, height: height - 1 }, [
    { color: "bookCoverDark", opacity: 0.25, backgroundOnly: true },
  ]);
  draw({ x, y, width, height });
  // Pencil, not paint: the colors fade into the paper.
  term.tint({ x, y: y + 1, width, height: height - 1 }, [{ color: "sketchLeaf", opacity: 0.25 }]);
  const tape = Math.floor((width - 6) / 2);
  term.tint({ x: x + tape, y: y - 1, width: 6, height: 2 }, [
    { color: "sketchTape", opacity: 0.75, backgroundOnly: true, quarters: 12 },
  ]);
  term.tint({ x: x + tape, y, width: 6, height: 1 }, [
    { color: "sketchTape", opacity: 0.6, backgroundOnly: true },
  ]);
}

/** A head in colored pencil. */
function drawFace(term: Terminal, inside: Rect, face: Face): void {
  const head = sketchHeads[face.head === "long" ? "long" : "short"];
  const pale = face.skin === "pale" || face.skin === "fair";
  const tones = {
    ...faceTones(face),
    ...(pale && { s: "sketchSkin" as const }),
    o: "bookFaded" as const,
  };
  const size = pictureSize(head);
  drawPicture(
    term,
    inside.x + Math.floor((inside.width - size.width) / 2),
    inside.y + inside.height - size.height,
    head,
    tones,
    "sketchLeaf",
  );
}
