import type { Translator } from "../i18n";
import { itemSlot, slotItem } from "../sim/rules/items";
import { weaponNoise } from "../sim/rules/noise";
import type { ItemInstance } from "../sim/state/items";
import type { DeepReadonly } from "../sim/state/readonly";
import type { Entity } from "../sim/state/state";
import type { ContentRegistry, ItemTemplate, WeaponAccuracy } from "../sim/templates";
import { fittedTemplate } from "../sim/rules/fittings";
import type { ColorId } from "./terminal";

export type ItemMeasure =
  "damage" | "blast" | "hit" | "range" | "magazine" | "noise" | "protection" | "weight";

interface Measured {
  readonly amount: number;
  readonly shown: string;
}
type Measures = Partial<Record<ItemMeasure, Measured>>;

/** Of these the smaller is the better. */
const burdens: ReadonlySet<ItemMeasure> = new Set(["noise", "weight"]);

export interface ItemComparison {
  readonly name: string;
  readonly slot: string;
  /** How the thing differs from the worn one, or nothing when there is nothing to compare. */
  mark(
    measure: ItemMeasure,
  ): { readonly sign: string; readonly tone: ColorId; readonly other: string } | undefined;
}

/** Dice with what is added to them: «2к6», «2к6−1». */
export function diceText(
  text: Translator,
  { dice: [count, sides], damageBonus = 0 }: Pick<WeaponAccuracy, "dice" | "damageBonus">,
): string {
  const dice = text.t("ui.inventory.dice", { count, sides });
  return damageBonus ? `${dice}${damageBonus > 0 ? "+" : "−"}${Math.abs(damageBonus)}` : dice;
}

/** What can be told of a thing in numbers. */
export function itemMeasures(
  content: ContentRegistry,
  text: Translator,
  template: ItemTemplate,
): Measures {
  const number = (value: number): Measured => ({ amount: value, shown: String(value) });
  const measures: Measures = {
    weight: {
      amount: template.weight,
      shown: text.t("ui.inventory.kilograms", { value: template.weight / 1000 }),
    },
  };
  if (template.kind === "armor") {
    measures.protection = number(template.protection);
  }
  if (template.kind !== "melee" && template.kind !== "ranged") {
    return measures;
  }
  const { weapon } = template;
  const explosion =
    template.kind === "ranged" ? content.items?.[template.weapon.ammo]?.explosion : undefined;
  if (explosion) {
    measures.damage = number(explosion.damage);
    measures.blast = number(explosion.radius);
  } else {
    const [count, sides] = weapon.dice;
    const bonus = weapon.damageBonus ?? 0;
    measures.damage = {
      amount: (count * (sides + 1)) / 2 + bonus,
      shown: diceText(text, weapon),
    };
    const hit = weapon.hitBonus ?? 0;
    measures.hit = {
      amount: hit,
      shown: text.t("ui.inventory.hitValue", { sign: hit > 0 ? "+" : "", value: hit }),
    };
  }
  if (template.kind === "ranged") {
    measures.range = number(template.weapon.range);
    measures.magazine = number(template.weapon.capacity);
  }
  const loudness = explosion ? content.noise?.loudness.blast : weaponNoise(content, weapon);
  if (loudness !== undefined) {
    const label = loudness >= 38 ? "deafening" : loudness >= 16 ? "loud" : "quiet";
    measures.noise = { amount: loudness, shown: text.t(`ui.inventory.noise.${label}`) };
  }
  return measures;
}

/** Sets a thing against the one the hero holds or wears in the same place. */
export function compareWithWorn(
  content: ContentRegistry,
  text: Translator,
  hero: DeepReadonly<Entity> | undefined,
  item: Readonly<ItemInstance>,
): ItemComparison | undefined {
  const template = content.items?.[item.templateId];
  const slot = template && itemSlot(template);
  const worn = hero && slot && slotItem(hero, slot);
  const other = worn && content.items?.[worn.templateId];
  if (!template || !slot || !worn || !other || worn.id === item.id) {
    return;
  }
  const mine = itemMeasures(content, text, fittedTemplate(content, template, item));
  const theirs = itemMeasures(content, text, fittedTemplate(content, other, worn));
  return {
    name: text.t(other.nameKey),
    slot: text.t(`ui.inventory.equipped.${slot}`),
    mark(id) {
      const a = mine[id];
      const b = theirs[id];
      if (!a || !b) {
        return;
      }
      const gain = (a.amount - b.amount) * (burdens.has(id) ? -1 : 1);
      return {
        sign: gain > 0 ? "▲" : gain < 0 ? "▼" : "=",
        tone: gain > 0 ? "ok" : gain < 0 ? "hostile" : "dim",
        other: b.shown,
      };
    },
  };
}
