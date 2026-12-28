import type { Translator } from "../../i18n";
import type { CommandResult, Game } from "../../sim/game";
import { progressionSummary } from "../../sim/rules/progression";
import { ATTRIBUTES } from "../../sim/state/progression";
import type { Attribute } from "../../sim/state/progression";
import type { ContentRegistry } from "../../sim/templates";
import { drawClipboard, layClipboard } from "../clipboard";
import { MemoryTerminal } from "../memory-terminal";
import { createSheetPile, drawEar, drawTurnedSheets, earOf } from "../sheet-turn";
import type { AnimatePile } from "../sheet-turn";
import type { Terminal } from "../terminal";
import { MIN_COLUMNS, MIN_ROWS } from "../terminal";
import { contains } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { print, printRight } from "../widgets/text";
import { createPerksSheet } from "./perks-sheet";
import { createPersonSheet } from "./person-sheet";
import { createRelationsSheet } from "./relations-sheet";
import type { Screen, ScreenStack } from "./screen-stack";
import { createStateSheet } from "./state-sheet";
import { createStatisticsPanel } from "./statistics-screen";

/** The sheets under the clip. */
type Section = "sheet" | "perks" | "state" | "relations" | "statistics";

interface CharacterOptions {
  readonly stack: ScreenStack;
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly text: Translator;
  readonly spend: (attribute: Attribute) => CommandResult;
  /** Opens at the sheet with wounds and everything else that acts on the body. */
  readonly stateFirst?: boolean;
  readonly animatePage?: AnimatePile | undefined;
}

export function createCharacterScreen({
  stack,
  game,
  content,
  text,
  spend,
  stateFirst = false,
  animatePage,
}: CharacterOptions): Screen {
  let selected = 0;
  let pending: Attribute | undefined;
  let rejection: string | undefined;
  let section: Section = stateFirst ? "state" : "sheet";
  let tabs: Rect[] = [];
  const person = createPersonSheet({ game, content, text });
  const perks = createPerksSheet(content, text);
  const state = createStateSheet(game, content, text);
  const relations = createRelationsSheet(game, content, text);
  const statistics = createStatisticsPanel(game, content, text);
  const sections: readonly Section[] = [
    "sheet",
    ...(content.perks?.length ? (["perks"] as const) : []),
    "state",
    ...(content.factionNames ? (["relations"] as const) : []),
    "statistics",
  ];

  const pile = createSheetPile(animatePage, () => stack.requestRender());
  /** The part whose sheets are still coming down after another one has been chosen. */
  let leaving: Section | undefined;
  /** Sheets as they looked lying flat, while any of them is off the pile. */
  let faces = new Map<number, MemoryTerminal>();
  let count = 1;
  let board: Rect | undefined;

  const hero = () => game.state.location.entities[game.state.core.playerId];
  function unspent(): number {
    const progress = hero()?.progression;
    return progress && content.progression
      ? progressionSummary(content.progression, progress).unspent
      : 0;
  }

  function open(next: Section): void {
    if (pending || !sections.includes(next) || next === section) {
      return;
    }
    pile.settle();
    leaving = section;
    section = next;
    rejection = undefined;
    faces = new Map();
    pile.home(() => {
      leaving = undefined;
      faces = new Map();
    });
  }

  function turnTo(page: number): void {
    if (!leaving && page >= 0 && page < count) {
      faces = new Map();
      pile.goTo(page);
      if (section === "relations") {
        relations.open(page);
      }
    }
  }

  function pagesOf(part: Section, area: Rect): number {
    return part === "state"
      ? state.pages(area)
      : part === "relations"
        ? relations.pages(area)
        : part === "statistics"
          ? statistics.pages(area)
          : 1;
  }
  /** Its own key opens a sheet and puts it back under the first one. */
  const toggle = (next: Section) => open(section === next ? "sheet" : next);

  const sheetArea = ({ x, y, width, height }: Rect): Rect => ({
    x: x + 3,
    y: y + 3,
    width: width - 6,
    height: height - 6,
  });

  /** Which way a press on the bent corner or on the sheets over the clip turns the pile. */
  function turning(cell: { readonly x: number; readonly y: number }): -1 | 0 | 1 {
    if (!board) {
      return 0;
    }
    const over = { ...board, y: board.y - 2, height: 4 };
    return pile.page() > 0 && contains(over, cell)
      ? -1
      : pile.page() < count - 1 && contains(earOf(board), cell)
        ? 1
        : 0;
  }

  /** One sheet with its tongue, the words on it and the line of keys. */
  function drawPage(term: Terminal, part: Section, page: number, shown = 1): void {
    const actor = hero();
    if (!board || !actor) {
      return;
    }
    const area = sheetArea(board);
    const pages = pagesOf(part, area);
    const left = area.x;
    const end = board.x + board.width - 4;
    const rule = board.y + board.height - 3;
    const hints = rule + 1;
    const clipboard = drawClipboard(
      term,
      board,
      text.t("ui.character.title").toUpperCase(),
      sections.map((name) => text.t(`ui.character.tab.${name}`)),
      sections.indexOf(section),
    );
    ({ tabs } = clipboard);
    print(term, board.x + 1, rule, "─".repeat(board.width - 2), "faint");
    const points = unspent();
    let hint: string | undefined;
    switch (part) {
      case "sheet":
        person.render(term, area, points > 0 ? selected : undefined);
        hint = points > 0 ? "ui.character.choose" : undefined;
        break;
      case "perks":
        perks.render(term, area, actor);
        hint = perks.ruled ? "ui.character.perkChoose" : undefined;
        break;
      case "state":
        state.render(term, area, page);
        break;
      case "relations":
        hint = relations.render(term, area, page) ? "ui.relations.choose" : undefined;
        break;
      case "statistics":
        statistics.renderPage(term, area, page);
    }
    if (pages > 1) {
      if (shown > 0) {
        drawPagedKeys(term, part, page, pages, hint, shown);
      }
    } else {
      if (pending) {
        const words = text.t("ui.character.confirm", { attribute: `attribute.${pending}` });
        print(term, left, hints, words, "warn");
      } else if (rejection) {
        print(term, left, hints, text.t(rejection), "warn");
      } else if (hint) {
        print(term, left, hints, text.t(hint), "dim");
      }
      const keys = pending ? [] : [text.t("ui.character.sections")];
      const close = text.t(pending ? "ui.character.cancel" : "ui.character.close");
      printRight(term, end, hints, [...keys, close].join("   "), "dim");
    }
    clipboard.age();
    if (page < pages - 1) {
      drawEar(term, board, shown);
    }
  }

  /** The lowest line of a sheet that has others below or above it. */
  function drawPagedKeys(
    term: Terminal,
    part: Section,
    page: number,
    pages: number,
    hint: string | undefined,
    shown: number,
  ): void {
    if (!board) {
      return;
    }
    const y = board.y + board.height - 2;
    const wide = board.width >= 96;
    const put = (x: number, words: string, tone: "dim" | "warn") =>
      print(term, x, y, words, tone, undefined, undefined, shown);
    const next = text.t("ui.character.next");
    const corner = board.x + board.width - 11 - [...next].length;
    if (page < pages - 1) {
      put(corner, next, "warn");
    }
    const count = text.t("ui.character.page", { page: page + 1, pages });
    const name = wide ? `${text.t(`ui.character.tab.${part}`)} · ${count}` : count;
    const place = corner - 3 - [...name].length;
    put(place, name, "dim");
    const keys = [
      ...(hint ? [text.t(hint)] : []),
      text.t("ui.character.turn"),
      text.t("ui.character.sections"),
      text.t(page ? "ui.character.toFirst" : "ui.character.closeSheet"),
    ];
    let words = keys.join("   ");
    // On a small screen the line keeps what is less known than Tab.
    if (board.x + 3 + [...words].length > place - 2) {
      keys.splice(keys.length - 2, 1);
      words = keys.join("   ");
    }
    put(board.x + 3, words, "dim");
  }

  return {
    acceptsTab: true,
    onAction(action) {
      const pressed =
        action.type === "pointer" && action.kind === "click"
          ? tabs.findIndex((tab) => contains(tab, action.cell))
          : -1;
      const paged = count > 1 && !leaving;
      const sideways =
        action.type === "move"
          ? ({ east: 1, west: -1 } as Record<string, number>)[action.direction]
          : undefined;
      const upright =
        action.type === "move"
          ? ({ south: 1, north: -1 } as Record<string, number>)[action.direction]
          : undefined;
      const step =
        action.type === "scrollText"
          ? Math.sign(action.delta)
          : (sideways ?? (section === "relations" ? undefined : upright));
      if (action.type === "openCharacter" && !pending) {
        pile.settle();
        stack.pop();
      } else if (action.type === "cancel" || action.type === "openCharacter") {
        if (pending) {
          pending = undefined;
        } else if (paged && pile.page() > 0) {
          turnTo(0);
        } else {
          pile.settle();
          stack.pop();
        }
      } else if (paged && step) {
        turnTo(pile.page() + step);
      } else if (
        paged &&
        action.type === "pointer" &&
        action.kind === "click" &&
        turning(action.cell)
      ) {
        turnTo(pile.page() + turning(action.cell));
      } else if (action.type === "switchPanel") {
        const step = action.back ? sections.length - 1 : 1;
        open(sections[(sections.indexOf(section) + step) % sections.length]!);
      } else if (pressed >= 0) {
        open(sections[pressed]!);
      } else if (action.type === "showStatistics") {
        toggle("statistics");
      } else if (action.type === "showPerks") {
        toggle("perks");
      } else if (action.type === "showWounds") {
        toggle("state");
      } else if (section === "perks") {
        perks.onAction(action);
      } else if (section === "relations") {
        relations.onAction(action);
        turnTo(relations.page());
      } else if (section !== "sheet" || unspent() <= 0) {
        return;
      } else if (action.type === "confirm") {
        if (pending) {
          const result = spend(pending);
          rejection = result.ok ? undefined : result.reason;
          pending = undefined;
        } else {
          pending = ATTRIBUTES[selected];
          rejection = undefined;
        }
      } else if (!pending && action.type === "move") {
        const delta = action.direction === "north" ? -1 : action.direction === "south" ? 1 : 0;
        selected = (selected + delta + ATTRIBUTES.length) % ATTRIBUTES.length;
      } else if (!pending && action.type === "pointer" && action.kind === "click") {
        const row = person.attributeAt(action.cell);
        selected = row < 0 ? selected : row;
      }
    },
    render(term) {
      const actor = hero();
      if (!actor?.progression || !content.progression) {
        return;
      }
      if (term.cols < MIN_COLUMNS || term.rows < MIN_ROWS) {
        return;
      }
      board = layClipboard(term);
      count = pagesOf(section, sheetArea(board));
      if (!leaving) {
        pile.fit(count);
      }
      const phases = pile.phases();
      const off = phases.filter((phase) => phase > 0).length;
      if (!off) {
        faces = new Map();
        drawPage(term, section, 0);
        return;
      }
      const flying = phases.flatMap((phase, index) => {
        if (!phase) {
          return [];
        }
        let face = faces.get(index);
        if (!face || face.cols !== term.cols || face.rows !== term.rows) {
          face = new MemoryTerminal(term.cols, term.rows);
          // The last sheet to come down is the first one of the part that has been chosen.
          drawPage(face, leaving && index > 0 ? leaving : section, index);
          face.flush();
          faces.set(index, face);
        }
        return [{ index, phase, face }];
      });
      drawPage(term, leaving ?? section, off, pile.freed(off));
      drawTurnedSheets(term, board, flying);
    },
  };
}
