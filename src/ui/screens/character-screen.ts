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
import { highlightRow, titledFrame } from "../widgets/box";
import { print, printRight, shortcut, wrapText } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";
import { createStatisticsScreen } from "./statistics-screen";

const ATTRIBUTE_ROW = 8;
const EFFECT_ROW = 17;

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
  let showPerks = false;
  let showWounds = woundsFirst;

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

  return {
    onAction(action) {
      if (action.type === "cancel" || action.type === "openCharacter") {
        if (pending) {
          pending = undefined;
        } else {
          stack.pop();
        }
      } else if (action.type === "showStatistics" && !pending) {
        stack.push(createStatisticsScreen(stack, game, content, text));
      } else if (action.type === "showPerks" && !pending && content.perks?.length) {
        showPerks = !showPerks;
        showWounds = false;
      } else if (action.type === "showWounds" && !pending) {
        showWounds = !showWounds;
        showPerks = false;
      } else if (!showWounds && !showPerks && action.type === "confirm" && canSpend()) {
        if (pending) {
          const result = spend(pending);
          rejection = result.ok ? undefined : result.reason;
          pending = undefined;
        } else {
          pending = ATTRIBUTES[selected];
          rejection = undefined;
        }
      } else if (!showWounds && !showPerks && !pending && action.type === "move" && canSpend()) {
        const delta = action.direction === "north" ? -1 : action.direction === "south" ? 1 : 0;
        selected = (selected + delta + ATTRIBUTES.length) % ATTRIBUTES.length;
      } else if (
        !showWounds &&
        !showPerks &&
        !pending &&
        action.type === "pointer" &&
        action.kind === "click" &&
        canSpend()
      ) {
        const { x, y } = action.cell;
        if (x > 1 && x < middle && y >= ATTRIBUTE_ROW && y < ATTRIBUTE_ROW + ATTRIBUTES.length) {
          selected = y - ATTRIBUTE_ROW;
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
      middle = Math.floor(term.cols / 2);
      const left = 3;
      const right = middle + 3;
      const end = term.cols - 3;
      const footer = term.rows - 5;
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

      titledFrame(
        term,
        { x: 0, y: 0, width: term.cols, height: term.rows },
        text.t("ui.character.title"),
        text.t("ui.character.form"),
      );
      print(
        term,
        0,
        6,
        "├" + "─".repeat(middle - 1) + "┬" + "─".repeat(term.cols - middle - 2) + "┤",
        "faint",
      );
      print(
        term,
        0,
        footer,
        "├" + "─".repeat(middle - 1) + "┴" + "─".repeat(term.cols - middle - 2) + "┤",
        "faint",
      );
      for (let y = 7; y < footer; y += 1) {
        term.put(middle, y, "│", "faint");
      }

      field(
        left,
        2,
        "ui.character.callsign",
        text.t(template?.nameKey ?? "creature.unknown.name"),
        12,
      );
      if (template?.occupationKey) {
        field(left, 3, "ui.character.occupation", text.t(template.occupationKey), 12);
      }
      const needs = actor.needs;
      const needsRules = content.needs;
      if (needs && needsRules) {
        needGauges.forEach((gauge, index) => {
          const y = 4 + index;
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
        2,
        "ui.character.level",
        text.t("ui.character.number", { value: progress.level }),
        12,
      );
      if (progress.next !== undefined) {
        drawBar(
          term,
          right + 12,
          3,
          14,
          progress.xp - progress.threshold,
          progress.next - progress.threshold,
          "item",
        );
      }
      heading(right, 3, "ui.character.experience");
      print(
        term,
        right,
        4,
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

      if (showWounds) {
        heading(left, 7, "ui.character.wounds");
        const injuries = woundsOf(content, actor);
        let y = 8;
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
      } else if (showPerks) {
        heading(left, 7, "ui.character.perks");
        let y = 8;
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
        heading(left, 7, "ui.character.attributes");
        const scale = Math.max(10, ...ATTRIBUTES.map((attribute) => stats[attribute]));
        ATTRIBUTES.forEach((attribute, index) => {
          const row = ATTRIBUTE_ROW + index;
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
          7,
          text.t("ui.character.points", { points: progress.unspent }),
          progress.unspent > 0 ? "warn" : "dim",
        );

        heading(left, 13, "ui.character.combat");
        field(
          left,
          14,
          "ui.character.accuracy",
          text.t("ui.character.percent", { value: stats.accuracy }),
        );
        field(
          left,
          15,
          "ui.character.damage",
          text.t("ui.character.range", { min: stats.minDamage, max: stats.maxDamage }),
        );
        field(
          left,
          16,
          "ui.character.armor",
          text.t("ui.character.number", { value: stats.armor }),
        );
        field(
          left,
          17,
          "ui.character.speed",
          text.t("ui.character.number", { value: stats.speed }),
        );
        if (template?.sightRadius !== undefined) {
          field(
            left,
            18,
            "ui.character.sight",
            text.t("ui.character.number", {
              value: sightRadius(content, actor),
            }),
          );
        }
        const { weight, capacity, level } = carriedLoad(content, actor);
        field(
          left,
          19,
          "ui.world.load",
          text.t("ui.world.loadValue", { weight: weight / 1000, capacity: capacity / 1000 }),
          20,
          level ? loadColor(level) : "text",
        );
        drawBar(term, left + 5, 19, 12, weight, capacity, loadColor(level));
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
          5,
          text.t("ui.party.line", { members: members.join(" · ") }),
          "ok",
          undefined,
          end - right + 1,
        );
      }
      heading(right, 7, "ui.character.condition");
      if (actor.health && maximum !== undefined) {
        const health = actor.health.hp;
        field(
          right,
          8,
          "ui.character.health",
          text.t("ui.world.healthValue", { health, maximum }),
          25,
        );
        drawBar(term, right + 12, 8, 11, health, maximum, healthColor(health, maximum));
      }
      if (actor.psi) {
        const limit = psiMaximum(stats.intelligence);
        const points = actor.psi.points;
        field(
          right,
          9,
          "ui.character.psi",
          text.t("ui.world.psiValue", { points, maximum: limit }),
          25,
        );
        drawBar(term, right + 12, 9, 11, points, limit, "psi");
      }
      heading(right, 11, "ui.character.equipment");
      EQUIP_SLOTS.forEach((slot, index) => {
        const item = slotItem(actor, slot);
        const profile = item && content.items?.[item.templateId];
        field(
          right,
          12 + index,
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
      const effectHeight = footer - EFFECT_ROW;
      maxOffset = Math.max(0, effectLines.length - effectHeight);
      scroll(0);
      heading(right, EFFECT_ROW - 1, "ui.character.effects");
      if (maxOffset > 0) {
        printRight(
          term,
          end,
          EFFECT_ROW - 1,
          text.t("ui.character.effectPage", {
            from: effectOffset + 1,
            to: effectOffset + effectHeight,
            count: effectLines.length,
          }),
          "dim",
        );
      }
      if (effectLines.length === 0) {
        heading(right, EFFECT_ROW, "ui.character.noEffects");
      }
      effectLines
        .slice(effectOffset, effectOffset + effectHeight)
        .forEach(({ text: line, tone }, row) => {
          print(term, right, EFFECT_ROW + row, line, tone, undefined, end - right + 1);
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
          footer + 2,
          text.t("ui.character.confirm", { attribute: `attribute.${pending}` }),
          "warn",
        );
      } else if (rejection) {
        print(term, left, footer + 2, text.t(rejection), "warn");
      } else if (!showWounds && !showPerks && progress.unspent > 0) {
        heading(left, footer + 2, "ui.character.choose");
      }
      if (maxOffset > 0) {
        heading(left, footer + 3, "ui.character.scroll");
      }
      if (!pending) {
        const endOfPerks = content.perks?.length
          ? shortcut(
              term,
              right,
              footer + 2,
              "K",
              text.t(showPerks ? "ui.character.perksBack" : "ui.character.perksKey"),
            )
          : right;
        shortcut(
          term,
          endOfPerks + 2,
          footer + 2,
          "W",
          text.t(showWounds ? "ui.character.perksBack" : "ui.character.woundsKey"),
        );
        shortcut(term, middle - 1, footer + 3, "Shift+K", text.t("ui.statistics.shortcut"));
      }
      printRight(
        term,
        end,
        footer + 3,
        text.t(pending ? "ui.character.cancel" : "ui.character.close"),
        "dim",
      );
    },
  };
}
