import type { Translator } from "../../i18n";
import type { Game } from "../../sim/game";
import { carriedLoad } from "../../sim/rules/carrying";
import { combatSummary, maximumHealth } from "../../sim/rules/combat";
import { slotItem } from "../../sim/rules/items";
import { needGauges, needPercent, needStage } from "../../sim/rules/needs";
import { companionsOf } from "../../sim/rules/party";
import { progressionSummary } from "../../sim/rules/progression";
import { psiMaximum } from "../../sim/rules/psi";
import { bodyZones, sightRadius, woundsOf } from "../../sim/rules/wounds";
import type { EquipSlot } from "../../sim/state/items";
import { ATTRIBUTES } from "../../sim/state/progression";
import type { Attribute } from "../../sim/state/progression";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import { BODY_FIGURE, drawBodyFigure } from "../body-figure";
import { createEffectWords } from "../effect-words";
import type { ColorId, Terminal } from "../terminal";
import { drawBar, healthColor, loadColor } from "../widgets/bar";
import type { Rect } from "../widgets/box";
import { fill } from "../widgets/box";
import { print, printRight } from "../widgets/text";

/** The rail of an attribute shows these values; the perks stand on it as diamonds. */
const RAIL = { from: 4, to: 18 } as const;
/** What is worn or held next to which part of the body. */
const WORN: readonly { readonly zone: string; readonly slot: EquipSlot }[] = [
  { zone: "head", slot: "light" },
  { zone: "torso", slot: "body" },
  { zone: "arm", slot: "hand" },
  { zone: "leg", slot: "belt" },
];

interface SheetOptions {
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly text: Translator;
}

/** The first sheet: needs, attributes with perks, figures of a fight, the body and what is on it. */
export function createPersonSheet({ game, content, text }: SheetOptions) {
  const effects = createEffectWords(text, content);
  let attributeRows: Rect[] = [];

  function drawAttribute(
    term: Terminal,
    { x, y, width }: Rect,
    attribute: Attribute,
    value: number,
    active: boolean,
  ): void {
    const bg: ColorId | undefined = active ? "selection" : undefined;
    if (active) {
      fill(term, { x: x - 2, y, width: width + 2, height: 1 }, "selection");
      term.put(x - 2, y, "›", "hero", bg);
    }
    print(term, x, y, text.t(`attribute.${attribute}`), active ? "hero" : "text", bg);
    printRight(term, x + 11, y, String(value), "hero", bg);
    const thresholds = (content.perks ?? [])
      .filter((perk) => perk.attribute === attribute)
      .map(({ threshold }) => threshold)
      .sort((a, b) => a - b);
    const left = x + 13;
    if (width - 13 >= RAIL.to - RAIL.from + 1) {
      for (let point = RAIL.from; point <= RAIL.to; point += 1) {
        const mark = thresholds.includes(point);
        const reached = value >= point;
        const tone: ColorId = reached ? (mark ? "item" : "text") : "faint";
        const ch = mark ? (reached ? "◆" : "◇") : reached ? "━" : "─";
        term.put(left + point - RAIL.from, y, ch, tone, bg);
      }
      return;
    }
    drawBar(term, left, y, 8, value, RAIL.to, "text", bg);
    thresholds.forEach((threshold, index) => {
      const reached = value >= threshold;
      term.put(left + 9 + index, y, reached ? "◆" : "◇", reached ? "item" : "faint", bg);
    });
  }

  return {
    /** Which attribute is on a cell. */
    attributeAt(cell: { readonly x: number; readonly y: number }): number {
      return attributeRows.findIndex(
        ({ x, y, width }) => cell.y === y && cell.x >= x - 2 && cell.x < x + width,
      );
    },
    render(term: Terminal, area: Rect, selected: number | undefined): void {
      attributeRows = [];
      const rules = content.progression;
      const actor = game.state.location.entities[game.state.core.playerId];
      if (!actor?.progression || !rules) {
        return;
      }
      const { x, width } = area;
      const airy = area.height >= 28 ? 1 : 0;
      const seam = x + (width >= 90 ? 40 : 31);
      const right = seam + 3;
      const end = x + width - 1;
      const progress = progressionSummary(rules, actor.progression);
      const stats = combatSummary(content, actor);

      const { needs } = actor;
      const needsRules = content.needs;
      let y = area.y;
      if (needs && needsRules) {
        needGauges.forEach((gauge, index) => {
          const stage = needStage(needsRules, needs, gauge);
          const penalty = stage && content.effects?.[stage.effect];
          const tone: ColorId = !penalty
            ? "ok"
            : (penalty.healthRecovery ?? penalty.psiRecovery ?? 100) <= 45
              ? "danger"
              : "warn";
          const status = stage?.statusKey ?? penalty?.nameKey ?? `ui.needs.${gauge}.normal`;
          print(term, x, y + index, text.t(`ui.needs.${gauge}`), "dim");
          drawBar(term, x + 11, y + index, 10, needPercent(needsRules, needs, gauge), 100, tone);
          print(term, x + 23, y + index, text.t(status), tone, undefined, 22);
        });
      }
      const column = Math.max(right + 12, end - 30);
      print(term, column, y, text.t("ui.character.level"), "dim");
      print(term, column + 9, y, String(progress.level), "hero");
      print(term, column, y + 1, text.t("ui.character.experience"), "dim");
      if (progress.next === undefined) {
        print(term, column + 9, y + 1, text.t("ui.character.xpMax", { xp: progress.xp }), "dim");
      } else {
        const reached = progress.xp - progress.threshold;
        drawBar(term, column + 9, y + 1, 10, reached, progress.next - progress.threshold, "item");
        const left = progress.next - progress.xp;
        print(term, column + 20, y + 1, text.t("ui.character.xpLeft", { left }), "dim");
      }
      y += 2 + airy;
      print(term, x - 2, y, "─".repeat(width + 3), "faint");
      term.put(seam, y, "┬", "faint");
      for (let row = y + 1; row < area.y + area.height; row += 1) {
        term.put(seam, row, "│", "faint");
      }
      const head = y + 1 + airy;

      // Attributes and perks.
      y = head;
      print(term, x, y, text.t("ui.character.attributes"), "dim");
      y += 1 + airy;
      const room = seam - x - 3;
      ATTRIBUTES.forEach((attribute, index) => {
        const rect = { x: x + 2, y, width: room, height: 1 };
        attributeRows.push(rect);
        drawAttribute(term, rect, attribute, stats[attribute], index === selected);
        y += 1;
      });
      y += airy;
      const { unspent } = progress;
      print(
        term,
        x + 2,
        y,
        text.t("ui.character.points", { points: unspent }),
        unspent > 0 ? "warn" : "dim",
      );
      y += 1;
      const nearest = (content.perks ?? [])
        .filter(
          ({ attribute, threshold }) =>
            threshold > stats[attribute] &&
            (selected === undefined || attribute === ATTRIBUTES[selected]),
        )
        .map((perk) => ({ perk, away: perk.threshold - stats[perk.attribute] }))
        .sort((a, b) => a.away - b.away)[0];
      if (nearest) {
        const { perk, away } = nearest;
        const words = text.t("ui.character.nextPerk", { name: perk.nameKey, away });
        print(term, x + 2, y, words, "dim", undefined, room);
      }
      y += 2;
      if (airy) {
        print(term, x, y, text.t("ui.character.combat"), "dim");
        y += 2;
      }
      const figure = (label: string, value: string, tone: ColorId = "text") => {
        print(term, x + 2, y, text.t(label), "dim");
        print(term, x + 19, y, value, tone, undefined, seam - x - 20);
        y += 1;
      };
      const usual = combatSummary(content, { ...actor, effects: [] });
      const than = (now: number, before: number): ColorId =>
        now < before ? "warn" : now > before ? "ok" : "text";
      figure(
        "ui.character.accuracy",
        text.t("ui.character.percent", { value: stats.accuracy }),
        than(stats.accuracy, usual.accuracy),
      );
      figure(
        "ui.character.damage",
        text.t("ui.character.range", { min: stats.minDamage, max: stats.maxDamage }),
        than(stats.maxDamage, usual.maxDamage),
      );
      figure("ui.character.armor", String(stats.armor));
      figure("ui.character.speed", String(stats.speed), than(stats.speed, usual.speed));
      if (creatureTemplate(content, actor.templateId)?.sightRadius !== undefined) {
        const sight = sightRadius(content, actor);
        const before = sightRadius(content, { ...actor, effects: [] });
        figure("ui.character.sight", String(sight), than(sight, before));
      }
      const { weight, capacity, level } = carriedLoad(content, actor);
      drawBar(term, x + 8, y, 10, weight, capacity, loadColor(level));
      figure(
        "ui.world.load",
        text.t("ui.world.loadValue", { weight: weight / 1000, capacity: capacity / 1000 }),
        level ? loadColor(level) : "text",
      );

      // The body, zone by zone, with what is worn beside each.
      y = head;
      print(term, right, y, text.t("ui.character.body"), "dim");
      const length = airy ? 10 : 6;
      const gauge = (key: string, value: number, most: number, tone: ColorId, row: number) => {
        const bar = end - 5 - length;
        printRight(term, end, row, `${value}/${most}`, tone);
        drawBar(term, bar, row, length, value, most, tone);
        printRight(term, bar - 2, row, text.t(key), "dim");
      };
      const maximum = maximumHealth(content, actor);
      if (actor.health && maximum !== undefined) {
        const { hp } = actor.health;
        gauge("ui.character.health", hp, maximum, healthColor(hp, maximum), y);
      }
      if (actor.psi) {
        const { points } = actor.psi;
        gauge("ui.character.psi", points, psiMaximum(stats.intelligence), "psi", y + 1);
      }
      const injuries = woundsOf(content, actor);
      const stateOf = (zone: string) => {
        const wound = injuries.find((entry) => entry.zone.id === zone);
        return {
          treatment: wound?.profile.treatment,
          state: wound?.wound.treated ? "treated" : (wound?.wound.severity ?? "healthy"),
        } as const;
      };
      const wounded = {
        healthy: "dim",
        light: "warn",
        heavy: "hostile",
        treated: "neutral",
      } as const;
      const top = head + 2;
      const step = 2 + airy;
      drawBodyFigure(term, right, top + airy, (zone) => {
        const { state } = stateOf(zone);
        return state === "healthy" ? "faint" : wounded[state];
      });
      const notes = right + BODY_FIGURE.width + 2;
      bodyZones(content, actor).forEach((zone, index) => {
        const row = top + airy + index * step;
        const { state, treatment } = stateOf(zone.id);
        term.put(notes, row, "─", "faint");
        print(term, notes + 2, row, text.t(zone.nameKey), "text");
        const room = end - notes - 11;
        const need = `ui.character.need.${treatment}`;
        const heavy = text.t("ui.character.heavyNeeds", { need });
        // In a narrow column the help matters more than the name of the trouble.
        const words =
          state !== "heavy"
            ? text.t(`ui.character.wound.${state}`)
            : [...heavy].length <= room
              ? heavy
              : text.t(need);
        print(term, notes + 12, row, words, wounded[state], undefined, room);
        const worn = WORN.find((entry) => entry.zone === zone.id);
        if (worn) {
          const item = slotItem(actor, worn.slot);
          const profile = item && content.items?.[item.templateId];
          const label = text.t(`ui.inventory.equipped.${worn.slot}`);
          print(term, notes + 2, row + 1, label, "dim");
          print(
            term,
            notes + 12,
            row + 1,
            profile
              ? text.t(profile.nameKey) +
                  (profile.kind === "ranged"
                    ? ` ${item.loaded ?? 0}/${profile.weapon.capacity}`
                    : "")
              : "—",
            profile ? "text" : "faint",
            undefined,
            room,
          );
        }
      });

      // What acts on the body, in short: the whole list has a sheet of its own.
      y = top + airy + Math.max(BODY_FIGURE.height, bodyZones(content, actor).length * step) + 1;
      const bottom = area.y + area.height;
      const active = effects.notes(actor, game.state.core.time);
      print(term, right, y, text.t("ui.character.effects"), "dim");
      const companions = companionsOf(game.state.location, actor.id);
      const lines = bottom - y - (airy ? 2 : 1) - (companions.length ? 1 + airy : 0);
      if (!active.length) {
        print(term, right + 9, y, text.t("ui.character.noEffects"), "dim");
      } else if (airy) {
        const shown = active.slice(0, active.length > lines ? lines - 1 : lines);
        shown.forEach(({ name, good, left }, row) => {
          print(term, right, y + 2 + row, name, good ? "ok" : "hostile");
          printRight(term, end, y + 2 + row, left, "dim");
        });
        if (shown.length < active.length) {
          const count = active.length - shown.length;
          const words = text.t("ui.character.moreEffects", { count });
          print(term, right, y + 2 + shown.length, words, "dim");
        }
      } else {
        let at = right + 9;
        for (const [index, { name, good }] of active.entries()) {
          const chip = ` ${name} `;
          const rest = active.length - index - 1;
          const more = rest
            ? 1 + [...text.t("ui.character.moreEffects", { count: rest })].length
            : 0;
          if (at + [...chip].length + more > end + 1) {
            print(term, at, y, text.t("ui.character.moreEffects", { count: rest + 1 }), "dim");
            break;
          }
          print(term, at, y, chip, "background", good ? "ok" : "hostile");
          at += [...chip].length + 1;
        }
      }
      if (companions.length) {
        const members = companions.map((companion) =>
          text.t("ui.party.health", {
            name:
              creatureTemplate(content, companion.templateId)?.nameKey ?? "creature.unknown.name",
            health: companion.health?.hp ?? 0,
            maximum: maximumHealth(content, companion) ?? 0,
          }),
        );
        const words = text.t("ui.party.line", { members: members.join(" · ") });
        print(term, right, bottom - 1, words, "ok", undefined, end - right + 1);
      }
    },
  };
}
