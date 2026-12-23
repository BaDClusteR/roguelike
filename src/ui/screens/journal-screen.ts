import type { Translator } from "../../i18n";
import type { Game } from "../../sim/game";
import type { EntryMark, QuestId } from "../../sim/quests/types";
import { caughtStations } from "../../sim/rules/radio";
import type { ContentRegistry } from "../../sim/templates";
import {
  drawBookTabs,
  drawCover,
  drawEdges,
  drawLeaf,
  drawTurning,
  layBook,
  turningLeaves,
  turningTime,
} from "../book";
import type { Book } from "../book";
import type { NotedCode } from "../found-codes";
import type { InputAction } from "../input/input";
import { penLine, strikeLines, writeByHand } from "../notebook-paper";
import { stationFrequency } from "../radio-words";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill, titledFrame } from "../widgets/box";
import { drawPicture, enlargePicture } from "../widgets/picture";
import { print } from "../widgets/text";
import {
  contentsIndent,
  flatWidth,
  INNER,
  layContents,
  layTopic,
  photoLeaf,
  photoScale,
  TOP,
} from "./journal-pages";
import type { PageSize } from "./journal-pages";
import { journalTopics } from "./journal-topics";
import type { Photo, Topic, TopicSection } from "./journal-topics";
import type { Screen, ScreenStack } from "./screen-stack";

/** Plays a movement of the given length; without a value it is over. */
export type AnimatePage = (
  duration: number,
  paint: (progress: number | undefined) => void,
) => () => void;

type Section = TopicSection | "radio";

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
const headings: Readonly<Record<Section, string>> = {
  ...tabLabels,
  habits: "ui.journal.met",
  radio: "ui.journal.radio.heading",
};

/** Empty rows under a station: room to write more about it later. */
const RADIO_GAP = 4;
/** How many leaves go over at once: the further the place in the book, the more of them. */
const LEAVES = { next: 1, neighbor: 2, contents: 5, section: 7 };

/** What the book is open at: the contents of a section or, with a topic, what is written there. */
interface View {
  readonly section: Section;
  /** The chosen line of the contents. */
  readonly cursor?: string | undefined;
  readonly topic?: string | undefined;
  /** The spread, counted from the first one of the contents or of the topic. */
  readonly leaf: number;
}

type Side = 0 | 1;

/**
 * The Courier's book. Every section but the radio opens with its contents over both pages, and a
 * topic has a spread of its own: Enter leafs to it, Esc leafs back.
 */
export function createJournalScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  animatePage?: AnimatePage,
): Screen {
  // Quests with something new in them that has not been opened yet.
  const fresh = new Set<string>();
  const source = { game, content, text, fresh };
  let view: View = { section: "quests", leaf: 0 };
  let flip: { from: View; forward: boolean; leaves: number; progress: number } | undefined;
  let stopFlip: (() => void) | undefined;
  let size: PageSize = { width: 36, height: 24, pictures: true };
  let rows: { id: string; rect: Rect }[] = [];
  let tabs: { section: Section; rect: Rect }[] = [];
  let pages: readonly Rect[] = [];
  let next: Rect | undefined;
  let close: Rect | undefined;

  const topicsOf = (section: Section): Topic[] =>
    section === "radio" ? [] : journalTopics(section, source);
  const stations = () => caughtStations(content, game.state.core);
  const perPage = () => Math.max(1, Math.floor((size.height - TOP + 2) / (2 + RADIO_GAP)));

  function sections(): Section[] {
    return [
      "quests",
      "habits",
      ...(["people", "findings"] as const).filter((section) => topicsOf(section).length),
      ...(stations().length ? (["radio"] as const) : []),
      ...(topicsOf("codes").length ? (["codes"] as const) : []),
    ];
  }

  const topicOf = ({ section, topic }: View): Topic | undefined =>
    topic === undefined ? undefined : topicsOf(section).find(({ id }) => id === topic);

  /** How many spreads there are at this place of the book. */
  function leavesOf(at: View): number {
    const topic = topicOf(at);
    const count = topic
      ? layTopic(topic, size, text).length
      : at.section === "radio"
        ? Math.ceil(stations().length / perPage())
        : layContents(topicsOf(at.section), size).length;
    return Math.max(1, Math.ceil(count / 2));
  }

  /** The page of the contents where a topic stands and its row there. */
  function placeOf(section: Section, id: string | undefined): { page: number; at: number } {
    const list = layContents(topicsOf(section), size);
    for (const [page, lines] of list.entries()) {
      const line = lines.find((line) => "topic" in line && line.topic.id === id);
      if (line) {
        return { page, at: line.at };
      }
    }
    return { page: 0, at: 0 };
  }

  /** The window may have changed since the view was opened, so the spread is found anew. */
  function settle(at: View): View {
    const list = topicsOf(at.section);
    const cursor = list.some(({ id }) => id === at.cursor) ? at.cursor : list[0]?.id;
    if (at.topic === undefined && at.section !== "radio") {
      return { ...at, cursor, leaf: Math.floor(placeOf(at.section, cursor).page / 2) };
    }
    return { ...at, cursor, leaf: Math.min(at.leaf, leavesOf(at) - 1) };
  }

  function order({ section, topic, leaf }: View): [number, number, number] {
    const index = topic === undefined ? 0 : topicsOf(section).findIndex(({ id }) => id === topic);
    return [sections().indexOf(section), topic === undefined ? 0 : index + 1, leaf];
  }

  function stop(): void {
    stopFlip?.();
    stopFlip = undefined;
    flip = undefined;
  }

  function go(to: View, leaves: number): void {
    stop();
    const from = view;
    view = settle(to);
    const [before, after] = [order(from), order(view)];
    const changed = after.findIndex((value, index) => value !== before[index]);
    if (!animatePage || changed < 0) {
      return;
    }
    flip = { from, forward: after[changed]! > before[changed]!, leaves, progress: 0 };
    stopFlip = animatePage(turningTime(leaves), (progress) => {
      if (progress === undefined) {
        flip = stopFlip = undefined;
      } else if (flip) {
        flip.progress = progress;
      }
      stack.requestRender();
    });
  }

  function openTopic(id: string, leaves: number): void {
    const { section } = view;
    const quest = section === "quests" ? game.state.core.quests?.[id as QuestId] : undefined;
    if (quest && quest.read < quest.entries.length) {
      const actor = game.state.core.playerId;
      game.execute({ type: "readQuest", actor, quest: id as QuestId });
    }
    fresh.delete(id);
    // A diary is opened where it ends, a picture where it is.
    const dated = section === "quests" || section === "findings";
    go({ section, cursor: id, topic: id, leaf: dated ? Infinity : 0 }, leaves);
  }

  /** Up and down: the next line of the contents or the next topic itself. */
  function choose(step: number): void {
    const list = topicsOf(view.section);
    if (!list.length) {
      return;
    }
    const index = list.findIndex(({ id }) => id === view.cursor);
    const { id } = list[(Math.max(0, index) + step + list.length) % list.length]!;
    if (view.topic === undefined) {
      go({ ...view, cursor: id }, LEAVES.next);
    } else {
      openTopic(id, LEAVES.neighbor);
    }
  }

  function turn(step: number): void {
    const leaf = view.leaf + step;
    if (leaf < 0 || leaf >= leavesOf(view)) {
      return;
    }
    if (view.topic === undefined && view.section !== "radio") {
      const lines = layContents(topicsOf(view.section), size)[leaf * 2] ?? [];
      const first = lines.find((line) => "topic" in line);
      go({ ...view, cursor: first && "topic" in first ? first.topic.id : undefined }, LEAVES.next);
    } else {
      go({ ...view, leaf }, LEAVES.next);
    }
  }

  /** Left and right change the side of the spread first, and only from its edge turn the leaf. */
  function across(step: number): void {
    if (view.topic !== undefined || view.section === "radio") {
      turn(step);
      return;
    }
    const { page, at } = placeOf(view.section, view.cursor);
    const lines = layContents(topicsOf(view.section), size)[page + step] ?? [];
    let nearest: { id: string; far: number } | undefined;
    for (const line of lines) {
      const far = Math.abs(line.at - at);
      if ("topic" in line && (!nearest || far < nearest.far)) {
        nearest = { id: line.topic.id, far };
      }
    }
    if (nearest) {
      go({ ...view, cursor: nearest.id }, LEAVES.next);
    }
  }

  function contentsOf(section: Section): View {
    const list = topicsOf(section);
    const start =
      section === "codes"
        ? // The codes open at the place where the hero is now, if something is written about it.
          (list.find(({ id }) => id === game.state.location.id) ?? list.at(-1))
        : (list.find((topic) => topic.fresh && !topic.mark) ?? list[0]);
    return { section, cursor: start?.id, leaf: 0 };
  }

  function show(section: Section): void {
    if (section !== view.section) {
      go(contentsOf(section), LEAVES.section);
    } else {
      back();
    }
  }

  function back(): boolean {
    if (view.topic === undefined) {
      return false;
    }
    go({ section: view.section, cursor: view.cursor, leaf: 0 }, LEAVES.contents);
    return true;
  }

  function drawContents(term: Terminal, area: Rect, at: View, side: Side): void {
    const { x, y, width } = area;
    const list = topicsOf(at.section);
    if (!side) {
      underline(term, x + 3, y + 1, text.t(headings[at.section]), width - 6);
    }
    if (!list.length) {
      if (!side) {
        writeByHand(term, x + 4, y + TOP, text.t("ui.journal.empty"), "bookFaded", width - 6);
      }
      return;
    }
    const indent = contentsIndent(list);
    for (const line of layContents(list, size)[at.leaf * 2 + side] ?? []) {
      let row = y + TOP + line.at;
      if ("group" in line) {
        writeByHand(term, x + 3, row, line.group, "bookMargin", width - 5);
        continue;
      }
      const { topic, lines } = line;
      const here = topic.id === at.cursor;
      const start = row;
      if (here) {
        writeByHand(term, x + 3, row, "→", "bookRed");
      }
      if (topic.glyph) {
        term.letter(x + 5, row, topic.glyph, "bookInk");
      }
      let end = x;
      for (const part of lines) {
        end = writeByHand(term, x + indent, row, part, "bookInk");
        if (topic.mark) {
          term.strike(x + indent, row, [...part].length, pen(topic.mark));
        }
        if (here) {
          penLine(term, x + indent, row, [...part].length, "bookRed");
        }
        row += 1;
      }
      const news = text.t("ui.journal.new");
      if (topic.fresh && end + 1 + [...news].length < x + width) {
        writeByHand(term, end + 1, row - 1, news, "bookRed");
      }
      if (topic.under) {
        writeByHand(term, x + indent, row, topic.under, "bookFaded", width - indent - 2);
        row += 1;
      }
      const rect = { x: x + 1, y: start, width: width - 2, height: row - start };
      rows.push({ id: topic.id, rect });
    }
  }

  function drawTopic(term: Terminal, area: Rect, topic: Topic, page: number): void {
    const { x, y, width } = area;
    const { title, under } = topic.heading ?? topic;
    const scale = topic.photo && photoScale(topic.photo, size);
    if (page % 2 === 0) {
      underline(term, x + 3, y + 1, title, width - 6);
    }
    if (page === 0) {
      const row = y + (topic.codes ? 2 : TOP);
      if (under) {
        writeByHand(term, x + 3, row, under, "bookFaded", width - 5);
      } else if (topic.figure) {
        const end = writeByHand(term, x + 3, row, topic.figure.label, "bookFaded");
        writeByHand(term, end + 1, row, topic.figure.value, "bookRed");
      }
      if (topic.photo && scale) {
        drawPhoto(term, area, topic.photo, scale);
      }
    }
    if (page === 1 && scale && topic.lead) {
      writeByHand(term, x + 3, y + TOP, topic.lead, "bookMargin", width - 5);
    }
    for (const line of layTopic(topic, size, text)[page] ?? []) {
      const row = y + TOP + line.at;
      if ("code" in line) {
        drawCode(term, x + 3, row, line);
        continue;
      }
      if (line.date) {
        writeByHand(term, x + 3, row, line.date, "bookFaded", width - 5);
      }
      const left = x + (line.bullet === undefined ? 4 : 6);
      if (line.bullet) {
        term.letter(x + 4, row, "•", line.ink ?? "bookInk");
      }
      line.lines.forEach((words, index) => {
        const at = row + (line.date ? 1 : 0) + index;
        writeByHand(term, left, at, words, line.ink ?? "bookInk");
        if (line.mark) {
          term.strike(left, at, [...words].length, pen(line.mark));
        }
      });
    }
  }

  /** Every station the Courier came upon, with room left under each. */
  function drawStations(term: Terminal, { x, y, width }: Rect, page: number): void {
    const heard = new Set(game.state.core.radio?.heard ?? []);
    if (page % 2 === 0) {
      underline(term, x + 3, y + 1, text.t(headings.radio), width - 6);
    }
    const from = page * perPage();
    stations()
      .slice(from, from + perPage())
      .forEach((station, index) => {
        const row = y + TOP + index * (2 + RADIO_GAP);
        const band = content.radio?.bands.find(({ id }) => id === station.band);
        const known = heard.has(station.id);
        const tune = stationFrequency(text, band, station);
        const head = `${text.t(`ui.radio.${station.band}`)} ${tune}`;
        const end = writeByHand(term, x + 4, row, head, "bookInk", width - 6);
        const name = known ? text.t(station.nameKey) : "???";
        const room = x + width - end - 4;
        writeByHand(term, end + 2, row, name, known ? "bookInk" : "bookRed", room);
        const note = text.t(known ? station.noteKey : "ui.journal.radio.unknown");
        writeByHand(term, x + 5, row + 1, note, "bookFaded", width - 8);
      });
  }

  /** One page of a view; without a view it is a clean one. */
  function drawPage(term: Terminal, book: Book, at: View | undefined, side: Side): void {
    const leaf = book.pages[side];
    drawLeaf(term, leaf, side === 0);
    if (!at) {
      return;
    }
    const area = { ...leaf, x: leaf.x + (side ? INNER : 0), width: leaf.width - INNER };
    const page = at.leaf * 2 + side;
    const topic = topicOf(at);
    if (topic) {
      drawTopic(term, area, topic, page);
    } else if (at.section === "radio") {
      drawStations(term, area, page);
    } else {
      drawContents(term, area, at, side);
    }
    if (side ? at.leaf < leavesOf(at) - 1 : at.leaf > 0) {
      const words = text.t(side ? "ui.journal.later" : "ui.journal.earlier");
      const x = side ? area.x + area.width - [...words].length - 4 : area.x + 3;
      writeByHand(term, x, area.y + area.height - 1, words, "bookMargin");
    }
  }

  /** How deep in the book a view is, from what is already written there. */
  const depth = (at: View) => {
    const all = sections();
    const topics = topicsOf(at.section).length + 1;
    const [section, topic] = order(at);
    return (section + topic / topics) / all.length;
  };

  function drawBook(term: Terminal, book: Book): void {
    drawCover(term, book);
    if (!flip) {
      drawEdges(term, book, depth(view));
      drawPage(term, book, view, 0);
      drawPage(term, book, view, 1);
      return;
    }
    const { from, forward, leaves, progress } = flip;
    const turned = turningLeaves(leaves, progress);
    drawEdges(term, book, depth(from) + (depth(view) - depth(from)) * progress);
    // Under the pile there is a clean page until its last leaf is up or its first one is down.
    const uncovered = turned.at(-1)! > 0 ? view : undefined;
    const covered = turned[0]! >= 1 ? undefined : from;
    drawPage(term, book, forward ? covered : uncovered, 0);
    drawPage(term, book, forward ? uncovered : covered, 1);
    drawTurning(term, book, turned, forward);
    // Nothing can be pointed at while the leaves are in the air.
    rows = [];
  }

  function drawFooter(term: Terminal): void {
    const inside = view.topic !== undefined;
    const flat = view.section === "radio";
    const many = leavesOf(view) > 1;
    const filled = topicsOf(view.section).length > 0;
    const wide = !flat && layContents(topicsOf(view.section), size).length > 1;
    const keys = [
      ...(filled ? [inside ? "neighbor" : "choose"] : []),
      ...(filled && !inside ? ["open"] : []),
      ...(inside || flat ? (many ? ["turn"] : []) : wide ? ["side"] : []),
    ];
    const row = term.rows - 2;
    const end = text.t(inside ? "ui.journal.back" : "ui.journal.close");
    const tab = text.t("ui.journal.next");
    const length = (value: string) => [...value].length;
    close = { x: term.cols - 3 - length(end), y: row, width: length(end), height: 1 };
    next = { x: close.x - 3 - length(tab), y: row, width: length(tab), height: 1 };
    let x = 3;
    for (const key of keys) {
      const words = text.t(`ui.journal.key.${key}`);
      if (x + length(words) > next.x - 2) {
        break;
      }
      print(term, x, row, words, "dim");
      x += length(words) + 3;
    }
    print(term, next.x, row, tab, "text");
    print(term, close.x, row, end, "text");
  }

  function onPointer(action: Extract<InputAction, { type: "pointer" }>): void {
    if (action.kind === "leave") {
      return;
    }
    if (action.kind === "wheel") {
      if (view.topic === undefined && view.section !== "radio") {
        choose(action.delta);
      } else {
        turn(action.delta);
      }
      return;
    }
    const id = rows.find(({ rect }) => contains(rect, action.cell))?.id;
    if (action.kind === "move") {
      if (id !== undefined && view.topic === undefined) {
        view = { ...view, cursor: id };
      }
    } else if (id !== undefined) {
      openTopic(id, LEAVES.contents);
    } else {
      const page = pages.findIndex((rect) => contains(rect, action.cell));
      if (page >= 0) {
        turn(page ? 1 : -1);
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
      view = contentsOf("quests");
    },
    onExit: stop,
    onAction(action) {
      const cell = action.type === "pointer" && action.kind === "click" ? action.cell : undefined;
      const tab = cell && tabs.find(({ rect }) => contains(rect, cell));
      if (action.type === "openJournal") {
        stack.pop();
      } else if (action.type === "cancel" || (cell && close && contains(close, cell))) {
        if (!back()) {
          stack.pop();
        }
      } else if (tab) {
        show(tab.section);
      } else if (action.type === "switchPanel" || (cell && next && contains(next, cell))) {
        const all = sections();
        const step = action.type === "switchPanel" && action.back ? all.length - 1 : 1;
        show(all[(all.indexOf(view.section) + step) % all.length]!);
      } else if (action.type === "confirm") {
        if (view.topic === undefined && view.cursor !== undefined) {
          openTopic(view.cursor, LEAVES.contents);
        }
      } else if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          choose(action.direction === "north" ? -1 : 1);
        } else if (action.direction === "west" || action.direction === "east") {
          across(action.direction === "west" ? -1 : 1);
        }
      } else if (action.type === "scrollText") {
        turn(action.delta);
      } else if (action.type === "pointer") {
        onPointer(action);
      }
    },
    render(term: Terminal) {
      rows = [];
      tabs = [];
      next = close = undefined;
      if (term.cols < 50 || term.rows < 14) {
        return;
      }
      const book = layBook(term);
      pages = book.pages;
      const { width, height } = book.pages[0];
      size = { width: width - INNER, height, pictures: !!term.supportsHalfBlocks };
      view = settle(view);
      titledFrame(
        term,
        { x: 0, y: 0, width: term.cols, height: term.rows },
        text.t(titles[view.section]),
      );
      drawBook(term, book);
      const all = sections();
      drawBookTabs(
        term,
        book,
        all.map((id) => text.t(tabLabels[id]).toUpperCase()),
        all.indexOf(view.section),
      ).forEach((rect, index) => tabs.push({ section: all[index]!, rect }));
      drawFooter(term);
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

/** A code and its place on one line, crossed out in one stroke when the door is behind. */
function drawCode(
  term: Terminal,
  x: number,
  y: number,
  line: { readonly code: NotedCode; readonly placeX: number; readonly lines: readonly string[] },
): void {
  const { digits, place, spent } = line.code;
  const ink = spent === "opened" ? "bookFaded" : "bookInk";
  const placeX = x + line.placeX - 3;
  writeByHand(term, x, y, [...digits].join(" "), ink);
  line.lines.forEach((part, index) =>
    writeByHand(term, placeX, y + index, part, place ? ink : "bookRed"),
  );
  if (spent) {
    strikeLines(term, x - 1, placeX, y, line.lines, spent === "broken" ? "bookRed" : "bookInk");
  }
}

/** A photo in the middle of the page, on a leaf held by a strip of tape. */
function drawPhoto(term: Terminal, page: Rect, photo: Photo, scale: number): void {
  const picture = enlargePicture(photo.rows, scale);
  const { width, height } = photoLeaf(photo, scale);
  // The middle of the flat part: the paper bends down to the spine.
  const x = page.x + Math.floor((flatWidth(page.width) - width) / 2);
  const y = Math.max(page.y + TOP + 2, page.y + Math.floor((page.height - height) / 2));
  fill(term, { x, y, width, height }, "sketchLeaf");
  // The leaf is a little askew: its lower right corner peeks out.
  term.tint({ x: x + width, y: y + 1, width: 1, height: height - 1 }, [
    { color: "bookCoverDark", opacity: 0.25, backgroundOnly: true },
  ]);
  drawPicture(term, x + 2, y + 1, picture, photo.tones, "sketchLeaf");
  const tape = x + Math.floor((width - 6) / 2);
  const LOWER = 12;
  term.tint({ x: tape, y: y - 1, width: 6, height: 1 }, [
    { color: "sketchTape", opacity: 0.75, backgroundOnly: true, quarters: LOWER },
  ]);
  term.tint({ x: tape, y, width: 6, height: 1 }, [
    { color: "sketchTape", opacity: 0.75, backgroundOnly: true },
  ]);
}
