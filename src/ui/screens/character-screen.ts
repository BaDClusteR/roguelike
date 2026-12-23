import { companionsOf } from "../../sim/rules/party";
import type { Translator } from "../../i18n";
import type { FactionId } from "../../sim/core/ids";
import { TICKS_PER_SECOND } from "../../sim/core/time";
import type { CommandResult, Game } from "../../sim/game";
import { combatSummary, hasPerk, maximumHealth } from "../../sim/rules/combat";
import { slotItem } from "../../sim/rules/items";
import { progressionSummary } from "../../sim/rules/progression";
import { needGauges, needStage } from "../../sim/rules/needs";
import { psiMaximum } from "../../sim/rules/psi";
import { attitude } from "../../sim/rules/relations";
import { bodyZones, sightRadius, woundsOf } from "../../sim/rules/wounds";
import { EQUIP_SLOTS } from "../../sim/state/items";
import { ATTRIBUTES } from "../../sim/state/progression";
import type { Attribute } from "../../sim/state/progression";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import type { ColorId } from "../terminal";
import { MIN_COLUMNS, MIN_ROWS } from "../terminal";
import { carriedLoad } from "../../sim/rules/carrying";
import { drawBar, healthColor, loadColor } from "../widgets/bar";
import { drawClipboard, layClipboard } from "../clipboard";
import { contains, highlightRow } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { print, printRight, wrapText } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";
import { createStatisticsPanel } from "./statistics-screen";

// Rows of the sheet, counted from the top of the board.
const HEAD_RULE = 7;
const HEADING_ROW = 8;
const ATTRIBUTE_ROW = 9;
const EFFECT_ROW = 18;

/** The sheets under the clip. */
type Section = "sheet" | "perks" | "wounds" | "statistics";

interface CharacterOptions {
  readonly stack: ScreenStack;
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly text: Translator;
  readonly spend: (attribute: Attribute) => CommandResult;
  readonly woundsFirst?: boolean;
}

export function createCharacterScreen({
  stack,
  game,
  content,
  text,
  spend,
  woundsFirst = false,
}: CharacterOptions): Screen {
  let selected = 0;
  let pending: Attribute | undefined;
  let rejection: string | undefined;
  let effectOffset = 0;
  let maxOffset = 0;
  let middle = 0;
  let board: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let section: Section = woundsFirst ? "wounds" : "sheet";
  let tabs: Rect[] = [];
  const statistics = createStatisticsPanel(game, content, text);
  const sections: readonly Section[] = [
    "sheet",
    ...(content.perks?.length ? (["perks"] as const) : []),
    "wounds",
    "statistics",
  ];

  const hero = () => game.state.location.entities[game.state.core.playerId];
  function canSpend(): boolean {
    const progress = hero()?.progression;
    return (
      !!progress &&
      !!content.progression &&
      progressionSummary(content.progression, progress).unspent > 0
    );
  }

  function scroll(delta: number): void {
    effectOffset = Math.max(0, Math.min(maxOffset, effectOffset + delta));
  }

  function open(next: Section): void {
    if (!pending && sections.includes(next)) {
      section = next;
      rejection = undefined;
    }
  }
  /** Its own key opens a sheet and puts it back under the first one. */
  const toggle = (next: Section) => open(section === next ? "sheet" : next);

  return {
    acceptsTab: true,
    onAction(action) {
      const pressed =
        action.type === "pointer" && action.kind === "click"
          ? tabs.findIndex((tab) => contains(tab, action.cell))
          : -1;
      if (action.type === "cancel" || action.type === "openCharacter") {
        if (pending) {
          pending = undefined;
        } else {
          stack.pop();
        }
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
        toggle("wounds");
      } else if (section === "statistics") {
        statistics.onAction(action);
      } else if (section === "sheet" && action.type === "confirm" && canSpend()) {
        if (pending) {
          const result = spend(pending);
          rejection = result.ok ? undefined : result.reason;
          pending = undefined;
        } else {
          pending = ATTRIBUTES[selected];
          rejection = undefined;
        }
      } else if (section === "sheet" && !pending && action.type === "move" && canSpend()) {
        const delta = action.direction === "north" ? -1 : action.direction === "south" ? 1 : 0;
        selected = (selected + delta + ATTRIBUTES.length) % ATTRIBUTES.length;
      } else if (
        section === "sheet" &&
        !pending &&
        action.type === "pointer" &&
        action.kind === "click" &&
        canSpend()
      ) {
        const { x, y } = action.cell;
        const row = y - board.y - ATTRIBUTE_ROW;
        if (x > board.x + 1 && x < middle && row >= 0 && row < ATTRIBUTES.length) {
          selected = row;
        }
      } else if (
        action.type === "scrollText" ||
        (action.type === "pointer" && action.kind === "wheel")
      ) {
        scroll(action.delta);
      }
    },
    render(term) {
      const actor = hero();
      const rules = content.progression;
      if (!actor?.progression || !rules || term.cols < MIN_COLUMNS || term.rows < MIN_ROWS) {
        return;
      }
      board = layClipboard(term);
      const { x: edge, y: top } = board;
      middle = edge + Math.floor(board.width / 2);
      const left = edge + 3;
      const right = middle + 3;
      const end = edge + board.width - 3;
      const footer = top + board.height - 4;
      const hints = footer + 2;
      const clipboard = drawClipboard(
        term,
        board,
        text.t("ui.character.title").toUpperCase(),
        sections.map((name) => text.t(`ui.character.tab.${name}`)),
        sections.indexOf(section),
      );
      ({ tabs } = clipboard);
      const rule = (y: number, seam = "") => {
        print(term, edge + 1, y, "─".repeat(board.width - 2), "faint");
        if (seam) {
          term.put(middle, y, seam, "faint");
        }
      };
      const wayOut = () => {
        const keys = pending ? [] : [text.t("ui.character.sections")];
        const close = text.t(pending ? "ui.character.cancel" : "ui.character.close");
        printRight(term, end, hints, [...keys, close].join("   "), "dim");
      };
      if (section === "statistics") {
        const area = { x: left, y: top + 3, width: end - left + 1, height: footer - top - 3 };
        const more = statistics.render(term, area);
        rule(footer + 1);
        if (more) {
          print(term, left, hints, text.t("ui.statistics.scroll"), "dim");
        }
        wayOut();
        clipboard.age();
        return;
      }
      const progress = progressionSummary(rules, actor.progression);
      const stats = combatSummary(content, actor);
      const template = creatureTemplate(content, actor.templateId);
      const maximum = maximumHealth(content, actor);
      const now = game.state.core.time;

      const field = (
        x: number,
        y: number,
        label: string,
        value: string,
        offset = 20,
        color: ColorId = "text",
      ) => {
        const max = x < middle ? middle - 2 : end;
        print(term, x, y, text.t(label), "dim", undefined, offset - 1);
        print(term, x + offset, y, value, color, undefined, max - x - offset + 1);
      };
      const heading = (x: number, y: number, key: string) => print(term, x, y, text.t(key), "dim");

      rule(top + HEAD_RULE, "┬");
      rule(footer, "┴");
      for (let y = top + HEAD_RULE + 1; y < footer; y += 1) {
        term.put(middle, y, "│", "faint");
      }

      field(
        left,
        top + 3,
        "ui.character.callsign",
        text.t(template?.nameKey ?? "creature.unknown.name"),
        12,
      );
      if (template?.occupationKey) {
        field(left, top + 4, "ui.character.occupation", text.t(template.occupationKey), 12);
      }
      const needs = actor.needs;
      const needsRules = content.needs;
      if (needs && needsRules) {
        needGauges.forEach((gauge, index) => {
          const y = top + 5 + index;
          const stage = needStage(needsRules, needs, gauge);
          const penalty = stage && content.effects?.[stage.effect];
          const tone = !penalty
            ? "ok"
            : (penalty.healthRecovery ?? penalty.psiRecovery ?? 100) <= 45
              ? "danger"
              : "warn";
          const status = stage?.statusKey ?? penalty?.nameKey ?? `ui.needs.${gauge}.normal`;
          field(left, y, `ui.needs.${gauge}`, text.t(status), 12, tone);
        });
      }
      field(
        right,
        top + 3,
        "ui.character.level",
        text.t("ui.character.number", { value: progress.level }),
        12,
      );
      if (progress.next !== undefined) {
        drawBar(
          term,
          right + 12,
          top + 4,
          14,
          progress.xp - progress.threshold,
          progress.next - progress.threshold,
          "item",
        );
      }
      heading(right, top + 4, "ui.character.experience");
      print(
        term,
        right,
        top + 5,
        progress.next === undefined
          ? text.t("ui.character.xpMax", { xp: progress.xp })
          : text.t("ui.character.xpNext", {
              xp: progress.xp,
              remaining: progress.next - progress.xp,
            }),
        "dim",
        undefined,
        end - right + 1,
      );

      if (section === "wounds") {
        heading(left, top + HEADING_ROW, "ui.character.wounds");
        const injuries = woundsOf(content, actor);
        let y = top + ATTRIBUTE_ROW;
        for (const zone of bodyZones(content, actor)) {
          const entry = injuries.find(({ zone: wounded }) => wounded.id === zone.id);
          const state = entry?.wound.treated ? "treated" : (entry?.wound.severity ?? "healthy");
          const tone = state === "heavy" ? "danger" : state === "light" ? "warn" : "dim";
          const name = text.t(zone.nameKey);
          print(
            term,
            left,
            y++,
            text.t("ui.character.woundRow", { name, state: `ui.character.wound.${state}` }),
            tone,
            undefined,
            middle - left - 1,
          );
          if (entry && state !== "healthy") {
            const key =
              state === "heavy"
                ? `ui.character.treatment.${entry.profile.treatment}`
                : "ui.character.treatment.rest";
            print(term, left + 2, y++, text.t(key), "dim", undefined, middle - left - 3);
          }
        }
        if (actor.bleeding && y < footer) {
          print(
            term,
            left,
            y,
            text.t("ui.character.woundBleeding"),
            "danger",
            undefined,
            middle - left - 1,
          );
        }
      } else if (section === "perks") {
        heading(left, top + HEADING_ROW, "ui.character.perks");
        let y = top + ATTRIBUTE_ROW;
        for (const attribute of ATTRIBUTES) {
          const list = (content.perks ?? [])
            .filter((perk) => perk.attribute === attribute)
            .sort((a, b) => a.threshold - b.threshold);
          if (list.length) {
            heading(left, y++, `attribute.${attribute}`);
          }
          for (const perk of list) {
            const open = hasPerk(content, actor, perk.rule);
            print(
              term,
              left + 2,
              y++,
              text.t(open ? "ui.character.perkAvailable" : "ui.character.perkNext", {
                name: perk.nameKey,
                threshold: perk.threshold,
              }),
              open ? "ok" : "dim",
              undefined,
              middle - left - 4,
            );
            if (!open) {
              break;
            }
          }
        }
      } else {
        heading(left, top + HEADING_ROW, "ui.character.attributes");
        const scale = Math.max(10, ...ATTRIBUTES.map((attribute) => stats[attribute]));
        ATTRIBUTES.forEach((attribute, index) => {
          const row = top + ATTRIBUTE_ROW + index;
          const active = progress.unspent > 0 && index === selected;
          const bg = active ? "selection" : undefined;
          if (active) {
            highlightRow(term, left, row, middle - left - 2);
          }
          print(term, left + 2, row, text.t(`attribute.${attribute}`), "text", bg);
          print(
            term,
            left + 20,
            row,
            text.t("ui.character.number", { value: stats[attribute] }),
            "hero",
            bg,
          );
          drawBar(
            term,
            left + 25,
            row,
            Math.min(12, middle - left - 27),
            stats[attribute],
            scale,
            "text",
            bg,
          );
        });
        printRight(
          term,
          middle - 2,
          top + HEADING_ROW,
          text.t("ui.character.points", { points: progress.unspent }),
          progress.unspent > 0 ? "warn" : "dim",
        );

        heading(left, top + 14, "ui.character.combat");
        field(
          left,
          top + 15,
          "ui.character.accuracy",
          text.t("ui.character.percent", { value: stats.accuracy }),
        );
        field(
          left,
          top + 16,
          "ui.character.damage",
          text.t("ui.character.range", { min: stats.minDamage, max: stats.maxDamage }),
        );
        field(
          left,
          top + 17,
          "ui.character.armor",
          text.t("ui.character.number", { value: stats.armor }),
        );
        field(
          left,
          top + 18,
          "ui.character.speed",
          text.t("ui.character.number", { value: stats.speed }),
        );
        if (template?.sightRadius !== undefined) {
          field(
            left,
            top + 19,
            "ui.character.sight",
            text.t("ui.character.number", {
              value: sightRadius(content, actor),
            }),
          );
        }
        const { weight, capacity, level } = carriedLoad(content, actor);
        field(
          left,
          top + 20,
          "ui.world.load",
          text.t("ui.world.loadValue", { weight: weight / 1000, capacity: capacity / 1000 }),
          20,
          level ? loadColor(level) : "text",
        );
        drawBar(term, left + 5, top + 20, 12, weight, capacity, loadColor(level));
      }
      const companions = companionsOf(game.state.location, actor.id);
      if (companions.length) {
        const members = companions.map((companion) =>
          text.t("ui.party.health", {
            name:
              creatureTemplate(content, companion.templateId)?.nameKey ?? "creature.unknown.name",
            health: companion.health?.hp ?? 0,
            maximum: maximumHealth(content, companion) ?? 0,
          }),
        );
        print(
          term,
          right,
          top + 6,
          text.t("ui.party.line", { members: members.join(" · ") }),
          "ok",
          undefined,
          end - right + 1,
        );
      }
      heading(right, top + HEADING_ROW, "ui.character.condition");
      if (actor.health && maximum !== undefined) {
        const health = actor.health.hp;
        field(
          right,
          top + 9,
          "ui.character.health",
          text.t("ui.world.healthValue", { health, maximum }),
          25,
        );
        drawBar(term, right + 12, top + 9, 11, health, maximum, healthColor(health, maximum));
      }
      if (actor.psi) {
        const limit = psiMaximum(stats.intelligence);
        const points = actor.psi.points;
        field(
          right,
          top + 10,
          "ui.character.psi",
          text.t("ui.world.psiValue", { points, maximum: limit }),
          25,
        );
        drawBar(term, right + 12, top + 10, 11, points, limit, "psi");
      }
      heading(right, top + 12, "ui.character.equipment");
      EQUIP_SLOTS.forEach((slot, index) => {
        const item = slotItem(actor, slot);
        const profile = item && content.items?.[item.templateId];
        field(
          right,
          top + 13 + index,
          `ui.inventory.equipped.${slot}`,
          text.t(profile?.nameKey ?? "ui.character.emptySlot"),
          12,
        );
      });

      const effectLines: { text: string; tone: ColorId }[] = [];
      function effect(label: string, tone: ColorId, description?: string): void {
        effectLines.push({ text: label, tone });
        if (description) {
          for (const line of wrapText(description, end - right - 1)) {
            effectLines.push({ text: "  " + line, tone: "dim" });
          }
        }
      }
      const seconds = (until: number) => Math.ceil((until - now) / TICKS_PER_SECOND);
      if (actor.bleeding) {
        effect(
          text.t("ui.world.effect", {
            name: "ui.world.bleeding",
            seconds: seconds(actor.bleeding.until),
          }),
          "warn",
          text.t("ui.character.bleeding"),
        );
      }
      for (const { effectId, expiresAt, stacks } of actor.effects ?? []) {
        const active = content.effects?.[effectId];
        if (active && !active.wound) {
          const label = active.need
            ? text.t(active.nameKey)
            : text.t(stacks > 1 ? "ui.world.effectStack" : "ui.world.effect", {
                name: active.nameKey,
                stacks,
                seconds: seconds(expiresAt),
              });
          effect(
            label,
            active.kind === "buff" ? "ok" : "warn",
            active.descriptionKey ? text.t(active.descriptionKey) : undefined,
          );
        }
      }
      const effectTop = top + EFFECT_ROW;
      const effectHeight = footer - effectTop;
      maxOffset = Math.max(0, effectLines.length - effectHeight);
      scroll(0);
      heading(right, effectTop - 1, "ui.character.effects");
      if (maxOffset > 0) {
        printRight(
          term,
          end,
          effectTop - 1,
          text.t("ui.character.effectPage", {
            from: effectOffset + 1,
            to: effectOffset + effectHeight,
            count: effectLines.length,
          }),
          "dim",
        );
      }
      if (effectLines.length === 0) {
        heading(right, effectTop, "ui.character.noEffects");
      }
      effectLines
        .slice(effectOffset, effectOffset + effectHeight)
        .forEach(({ text: line, tone }, row) => {
          print(term, right, effectTop + row, line, tone, undefined, end - right + 1);
        });

      if (content.factionNames && actor.faction) {
        (Object.entries(content.factionNames) as [FactionId, string][])
          .slice(0, 2)
          .forEach(([faction, name], index) => {
            const standing = attitude(content, { id: 0, faction }, actor, game.state.core);
            print(
              term,
              index === 0 ? left : right,
              footer + 1,
              text.t("ui.character.relation", {
                name,
                attitude: `ui.character.relation.${standing}`,
              }),
              standing === "hostile" ? "hostile" : standing === "friendly" ? "ok" : "neutral",
            );
          });
      }
      if (pending) {
        print(
          term,
          left,
          hints,
          text.t("ui.character.confirm", { attribute: `attribute.${pending}` }),
          "warn",
        );
      } else if (rejection) {
        print(term, left, hints, text.t(rejection), "warn");
      } else if (section === "sheet" && progress.unspent > 0) {
        heading(left, hints, "ui.character.choose");
      }
      wayOut();
      clipboard.age();
    },
  };
}
