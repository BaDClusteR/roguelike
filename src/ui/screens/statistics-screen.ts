import type { Translator } from "../../i18n";
import { TICKS_PER_MINUTE } from "../../sim/core/time";
import type { Game } from "../../sim/game";
import type { DamageCause } from "../../sim/state/statistics";
import { isItemTemplateId } from "../../sim/state/items";
import { isEffectId, isPsiAbilityId } from "../../sim/state/effects";
import { creatureTemplate } from "../../sim/templates";
import type { ContentRegistry, CreatureTemplate } from "../../sim/templates";
import type { InputAction } from "../input/input";
import type { ColorId, Terminal } from "../terminal";
import { drawBar } from "../widgets/bar";
import { titledFrame } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { print, printRight } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

function entries<T>(table: Readonly<Record<string, T | undefined>>) {
  return Object.entries(table).flatMap(([id, value]) =>
    value === undefined ? [] : [[id, value] as const],
  );
}

export function damageCauseLabel(
  text: Translator,
  content: ContentRegistry,
  cause: DamageCause | undefined,
  fatal = false,
): string {
  const unknown = "ui.statistics.unknown";
  if (!cause) {
    return text.t(unknown);
  }
  const item = (id: string | undefined) =>
    isItemTemplateId(id) ? content.items?.[id]?.nameKey : undefined;
  switch (cause.kind) {
    case "attack": {
      const weapon = item(cause.weapon);
      const creature = creatureTemplate(content, cause.creature)?.nameKey;
      return text.t(fatal ? (creature ?? weapon ?? unknown) : (weapon ?? "ui.statistics.unarmed"));
    }
    case "blast": {
      const { explosive } = cause;
      const source =
        (isItemTemplateId(explosive)
          ? item(explosive)
          : explosive && content.objects?.[explosive]?.nameKey) || "ui.statistics.blast";
      const weapon = item(cause.weapon);
      return weapon ? text.t("ui.statistics.blastWeapon", { source, weapon }) : text.t(source);
    }
    case "effect": {
      const { id } = cause;
      return text.t(
        (isEffectId(id)
          ? content.effects?.[id]?.nameKey
          : isPsiAbilityId(id)
            ? content.psiAbilities?.[id]?.nameKey
            : item(id)) ?? unknown,
      );
    }
  }
}

/** A row of a column: a line of words, or a drawing as wide as the column. */
type Row = (term: Terminal, x: number, y: number, width: number) => void;

const blank: Row = () => undefined;
const TALLY = 24;

/** The figures of the run in two columns with their own scrolling, for any sheet they are put on. */
export function createStatisticsPanel(game: Game, content: ContentRegistry, text: Translator) {
  let offset = 0;
  let limit = 0;
  let height = 0;
  let scrollbar: ReturnType<typeof drawScrollbar>;
  const move = (delta: number) => {
    offset = Math.max(0, Math.min(limit, offset + delta));
  };
  const itemOf = (id: string) => (isItemTemplateId(id) ? content.items?.[id] : undefined);
  const nameOf = (id: string) => text.t(itemOf(id)?.nameKey ?? id);

  const heading =
    (key: string, count?: number): Row =>
    (term, x, y) => {
      const title = text.t(key);
      print(term, x, y, title, "dim");
      if (count) {
        print(term, x + [...title].length + 2, y, String(count), "hero");
      }
    };
  const words =
    (line: string, tone: ColorId): Row =>
    (term, x, y, width) =>
      print(term, x, y, line, tone, undefined, width);
  const field =
    (key: string, value: string, tone: ColorId = "text"): Row =>
    (term, x, y, width) => {
      const label = text.t(key);
      print(term, x, y, label, "text");
      const room = width - [...label].length - 2;
      printRight(term, x + width - 1, y, [...value].slice(0, room).join(""), tone);
    };
  /** Two such bars one under the other are read against each other. */
  const measure =
    (key: string, value: number, most: number, tone: ColorId): Row =>
    (term, x, y, width) => {
      print(term, x, y, text.t(key), "text");
      drawBar(term, x + 8, y, width - 15, value, most, tone);
      printRight(term, x + width - 1, y, String(value), tone);
    };

  function road(): Row[] {
    const { statistics, time, quests } = game.state.core;
    const orders = Object.values(quests ?? {});
    const count = (status: string) => orders.filter((quest) => quest?.status === status).length;
    const minutes = Math.floor(time / TICKS_PER_MINUTE);
    const span = { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
    return [
      heading("ui.statistics.road"),
      field("ui.statistics.steps", String(statistics.steps), "hero"),
      field("ui.statistics.time", text.t("ui.statistics.timeValue", span), "hero"),
      field("ui.statistics.doors", String(statistics.doors), "hero"),
      field(
        "ui.statistics.quests",
        text.t("ui.statistics.questsValue", { done: count("done"), failed: count("failed") }),
        !orders.length ? "dim" : count("failed") > count("done") ? "warn" : "ok",
      ),
      field("ui.statistics.saves", String(statistics.saves), "dim"),
    ];
  }

  function pain(): Row[] {
    const { damageDealt, damageTaken, strongestHit, death } = game.state.core.statistics;
    const most = Math.max(1, damageDealt, damageTaken);
    const cause = (value: DamageCause | undefined, fatal = false) =>
      damageCauseLabel(text, content, value, fatal);
    return [
      heading("ui.statistics.pain"),
      measure("ui.statistics.dealt", damageDealt, most, "ok"),
      measure("ui.statistics.taken", damageTaken, most, "hostile"),
      ...(strongestHit
        ? [
            field(
              "ui.statistics.peak",
              text.t("ui.statistics.peakValue", {
                amount: strongestHit.amount,
                cause: cause(strongestHit.cause),
              }),
            ),
          ]
        : []),
      ...(death ? [field("ui.statistics.death", cause(death, true), "danger")] : []),
    ];
  }

  function weapons(): Row[] {
    const used = entries(game.state.core.statistics.shots).sort(
      ([, a], [, b]) => b.fired - a.fired,
    );
    return [
      heading("ui.statistics.weapons"),
      ...(used.length
        ? used.flatMap(([id, { fired, hit }], index): Row[] => [
            // The one fired most often is the favorite.
            (term, x, y, width) => {
              print(term, x, y, nameOf(id), index ? "text" : "item");
              const shots = text.t("ui.statistics.shots", { fired, hit });
              printRight(term, x + width - 1, y, shots, "dim");
            },
            (term, x, y, width) => {
              const percent = Math.round((hit * 100) / fired);
              drawBar(term, x, y, width - 6, hit, fired, index ? "neutral" : "item");
              const value = text.t("ui.character.percent", { value: percent });
              printRight(term, x + width - 1, y, value, "text");
            },
          ])
        : [words(text.t("ui.statistics.noShots"), "dim")]),
    ];
  }

  /** The fallen stand in a row by their letters, as they stood on the map. */
  function fallen(): Row[] {
    const { kills, strongest } = game.state.core.statistics;
    const rows = entries(kills).sort(([, a], [, b]) => b - a);
    const best = strongest && creatureTemplate(content, strongest.creature)?.nameKey;
    return [
      heading(
        "ui.statistics.kills",
        rows.reduce((sum, [, count]) => sum + count, 0),
      ),
      ...(rows.length
        ? rows.flatMap(([id, count]): Row[] => {
            const templates: Readonly<Record<string, CreatureTemplate | undefined>> =
              content.creatures;
            const template = templates[id];
            return [
              (term, x, y, width) => {
                print(term, x, y, text.t(template?.nameKey ?? id), "text");
                printRight(term, x + width - 1, y, `×${count}`, "text");
              },
              (term, x, y, width) => {
                const shown = Math.min(count, TALLY, Math.floor((width - 2) / 2));
                for (let index = 0; index < shown; index += 1) {
                  term.put(x + index * 2, y, template?.glyph?.ch ?? "?", "hostile");
                }
                if (shown < count) {
                  term.put(x + shown * 2, y, "…", "dim");
                }
              },
            ];
          })
        : [words(text.t("ui.statistics.noKills"), "dim")]),
      ...(best ? [words(text.t("ui.statistics.strongest", { name: best }), "dim")] : []),
    ];
  }

  function used(): Row[] {
    const rows = entries(game.state.core.statistics.itemsUsed).sort(([, a], [, b]) => b - a);
    return [
      heading("ui.statistics.items"),
      ...(rows.length
        ? rows.map(([id, count]): Row => (term, x, y, width) => {
            term.put(x, y, itemOf(id)?.glyph.ch ?? "·", "item");
            print(term, x + 2, y, nameOf(id), "text", undefined, width - 8);
            printRight(term, x + width - 1, y, `×${count}`, "text");
          })
        : [words(text.t("ui.statistics.noItems"), "dim")]),
    ];
  }

  const columnsOf = (area: Rect): Row[][][] => {
    const airy = area.height >= 28;
    const between = airy ? [blank, blank] : [blank];
    return [
      [road(), pain(), weapons()],
      [fallen(), used()],
    ].map((parts) => parts.map((part, index) => (index ? [...between, ...part] : part)));
  };
  const drawColumns = (term: Terminal, area: Rect, columns: readonly (readonly Row[])[]) => {
    const width = Math.min(46, Math.floor((area.width - 9) / 2));
    const step = Math.floor((area.width - 2) / 2);
    columns.forEach((rows, index) => {
      rows.forEach((row, line) => {
        row(term, area.x + index * step, area.y + line, width);
      });
    });
    for (let row = 0; row < area.height; row += 1) {
      term.put(area.x + step - 3, area.y + row, "│", "faint");
    }
  };
  /** Both columns cut into sheets. A part that does not fit starts on the next one. */
  const sheetsOf = (area: Rect): Row[][][] =>
    columnsOf(area).map((parts) => {
      const sheets: Row[][] = [[]];
      for (const part of parts) {
        const open = sheets.at(-1)!;
        if (open.length + part.length <= area.height) {
          open.push(...part);
          continue;
        }
        const whole = part.slice(part.findIndex((row) => row !== blank));
        for (let from = 0; from < whole.length; from += area.height) {
          const rows = whole.slice(from, from + area.height);
          if (sheets.at(-1)!.length) {
            sheets.push(rows);
          } else {
            sheets[sheets.length - 1] = rows;
          }
        }
      }
      return sheets;
    });

  return {
    pages: (area: Rect): number => Math.max(...sheetsOf(area).map(({ length }) => length)),
    renderPage(term: Terminal, area: Rect, page: number): void {
      drawColumns(
        term,
        area,
        sheetsOf(area).map((sheets) => sheets[page] ?? []),
      );
    },
    onAction(action: InputAction): void {
      if (action.type === "move") {
        move(action.direction === "north" ? -1 : action.direction === "south" ? 1 : 0);
      } else if (action.type === "scrollText") {
        move(action.delta * (action.line ? 1 : height));
      } else if (action.type === "pointer") {
        if (action.kind === "wheel") {
          move(action.delta);
        } else if (action.kind === "click" || (action.kind === "move" && action.dragFrom)) {
          move(scrollbar?.(action.cell, action.kind === "move" ? action.dragFrom : undefined) ?? 0);
        }
      }
    },
    /** Whether there is more than the area shows. */
    render(term: Terminal, area: Rect): boolean {
      const columns = columnsOf(area).map((parts) => parts.flat());
      height = Math.max(0, area.height);
      const lines = Math.max(...columns.map((rows) => rows.length));
      limit = Math.max(0, lines - height);
      move(0);
      drawColumns(
        term,
        area,
        columns.map((rows) => rows.slice(offset, offset + height)),
      );
      scrollbar = drawScrollbar(
        term,
        { x: area.x + area.width - 1, y: area.y },
        height,
        lines,
        offset,
        "text",
        "dim",
        "background",
      );
      return limit > 0;
    },
  };
}

export function createStatisticsScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
): Screen {
  const panel = createStatisticsPanel(game, content, text);
  return {
    onAction(action) {
      if (
        action.type === "cancel" ||
        action.type === "showStatistics" ||
        action.type === "openCharacter"
      ) {
        stack.pop();
      } else {
        panel.onAction(action);
      }
    },
    render(term) {
      const { cols, rows } = term;
      titledFrame(term, { x: 0, y: 0, width: cols, height: rows }, text.t("ui.statistics.title"));
      if (panel.render(term, { x: 3, y: 2, width: cols - 5, height: rows - 4 })) {
        print(term, 3, rows - 2, text.t("ui.statistics.scroll"), "dim");
      }
      printRight(term, cols - 3, rows - 2, text.t("ui.character.close"), "dim");
    },
  };
}
