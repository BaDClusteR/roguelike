import type { Translator } from "../../i18n";
import { TICKS_PER_SECOND } from "../../sim/core/time";
import type { Game } from "../../sim/game";
import type { DamageCause } from "../../sim/state/statistics";
import { isItemTemplateId } from "../../sim/state/items";
import { isEffectId, isPsiAbilityId } from "../../sim/state/effects";
import { creatureTemplate } from "../../sim/templates";
import type { ContentRegistry, CreatureTemplate } from "../../sim/templates";
import type { InputAction } from "../input/input";
import type { ColorId, Terminal } from "../terminal";
import { titledFrame } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { print, printRight, wrapText } from "../widgets/text";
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

/** The figures of the run with their own scrolling, for any sheet they are put on. */
export function createStatisticsPanel(game: Game, content: ContentRegistry, text: Translator) {
  let offset = 0;
  let limit = 0;
  let height = 0;
  let scrollbar: ReturnType<typeof drawScrollbar>;
  const move = (delta: number) => {
    offset = Math.max(0, Math.min(limit, offset + delta));
  };
  return {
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
      const { statistics, time, quests } = game.state.core;
      const { shots, kills, itemsUsed, strongest, strongestHit } = statistics;
      const weapons = entries(shots).sort(([, a], [, b]) => b.fired - a.fired);
      const creatures = entries(kills);
      const templates: Readonly<Record<string, CreatureTemplate | undefined>> = content.creatures;
      const orders = Object.values(quests ?? {});
      const seconds = Math.floor(time / TICKS_PER_SECOND);
      const itemName = (id: string) =>
        isItemTemplateId(id) ? (content.items?.[id]?.nameKey ?? id) : id;
      const empty = "ui.statistics.empty";
      const rows: { label: string; tone: ColorId }[] = [];
      const add = (label: string, tone: ColorId = "text") => {
        rows.push({ label, tone });
      };
      const field = (key: string, value: string | number) => add(text.t(key, { value }));
      field("ui.statistics.steps", statistics.steps);
      add(
        text.t("ui.statistics.time", {
          hours: Math.floor(seconds / 3600),
          minutes: Math.floor(seconds / 60) % 60,
          seconds: seconds % 60,
        }),
      );
      field("ui.statistics.saves", statistics.saves);
      add(
        text.t("ui.statistics.quests", {
          done: orders.filter((quest) => quest?.status === "done").length,
          failed: orders.filter((quest) => quest?.status === "failed").length,
        }),
      );
      add(
        text.t("ui.statistics.damage", {
          dealt: statistics.damageDealt,
          taken: statistics.damageTaken,
        }),
      );
      field(
        "ui.statistics.peak",
        strongestHit
          ? text.t("ui.statistics.peakValue", {
              amount: strongestHit.amount,
              cause: damageCauseLabel(text, content, strongestHit.cause),
            })
          : text.t(empty),
      );
      if (statistics.death) {
        add(
          text.t("ui.statistics.death", {
            cause: damageCauseLabel(text, content, statistics.death, true),
          }),
          "danger",
        );
      }
      add("");
      field("ui.statistics.favorite", weapons[0] ? text.t(itemName(weapons[0][0])) : text.t(empty));
      for (const [id, { fired, hit }] of weapons) {
        add(
          text.t("ui.statistics.weapon", {
            weapon: itemName(id),
            fired,
            hit,
            accuracy: Math.round((hit * 100) / fired),
          }),
        );
      }
      add("");
      field(
        "ui.statistics.kills",
        creatures.reduce((total, [, count]) => total + count, 0),
      );
      add(
        text.t("ui.statistics.strongest", {
          name: (strongest && creatureTemplate(content, strongest.creature)?.nameKey) || empty,
        }),
      );
      for (const [id, count] of creatures) {
        add(
          text.t("ui.statistics.count", {
            name: templates[id]?.nameKey ?? id,
            count,
          }),
        );
      }
      add("");
      add(text.t("ui.statistics.items"), "dim");
      const used = entries(itemsUsed);
      if (used.length === 0) {
        add(text.t(empty), "dim");
      }
      for (const [id, count] of used) {
        add(text.t("ui.statistics.count", { name: itemName(id), count }));
      }

      height = Math.max(0, area.height);
      // The last two columns are left for the scrollbar.
      const width = Math.max(1, area.width - 2);
      const lines = rows.flatMap(({ label, tone }) =>
        wrapText(label, width).map((line) => ({ line, tone })),
      );
      limit = Math.max(0, lines.length - height);
      move(0);
      lines.slice(offset, offset + height).forEach(({ line, tone }, row) => {
        print(term, area.x, area.y + row, line, tone);
      });
      scrollbar = drawScrollbar(
        term,
        { x: area.x + area.width - 1, y: area.y },
        height,
        lines.length,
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
