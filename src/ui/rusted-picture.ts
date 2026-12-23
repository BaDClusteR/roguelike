import type { Translator } from "../i18n";
import { hashString } from "../sim/core/hash";
import { ordnanceOf } from "../sim/rules/ordnance";
import { ageOf, rustStage, SEIZED_AGE, wearStage } from "../sim/rules/rust";
import type { ItemInstance } from "../sim/state/items";
import type { ItemTemplate } from "../sim/templates";
import { grain } from "./grain";
import type { ColorId } from "./terminal";
import { smoothNoise } from "./half-cells";

/** The colors of bare metal. Wood, paper and paint do not rust. */
const IRON: ReadonlySet<string> = new Set(["dim", "faint", "text", "lockedMetal", "wreck"]);
const RUST = { "1": "rustStain", "2": "rustBody", "3": "rustFlake", "4": "rustPit" } as const;

interface Picture {
  readonly rows: readonly string[];
  readonly tones: Readonly<Record<string, string>>;
}

/** Rust creeps over a picture from a few spots. The same seed always gives the same spots. */
export function rustedPicture(
  picture: Picture,
  seed: string,
  amount: number,
  paint: readonly string[] = [],
): Picture {
  if (amount <= 0) {
    return picture;
  }
  const { rows, tones } = picture;
  const key = hashString(seed) % 100_000;
  const spread = Math.min(0.95, amount);
  // On a picture with steel in it the brown is a wooden grip, alone it is the thing itself.
  const steel = rows.some((row) => [...row].some((letter) => IRON.has(tones[letter] ?? "")));
  return {
    tones: { ...tones, ...RUST },
    rows: rows.map((row, y) =>
      [...row]
        .map((letter, x) => {
          const tone = tones[letter];
          if (!tone || !(IRON.has(tone) || paint.includes(tone) || (!steel && tone === "metal"))) {
            return letter;
          }
          const field = smoothNoise(key, x / 3.2, y / 2.4) * 0.75 + grain(key + 1, x, y) * 0.25;
          const depth = spread * 1.05 - field;
          if (depth <= 0) {
            return letter;
          }
          const spot = grain(key + 2, x, y);
          // Deep inside a spot the iron is eaten through, at its edge it has only got a stain.
          return depth < 0.08 ? "1" : spot > 0.9 && depth > 0.3 ? "4" : spot > 0.62 ? "3" : "2";
        })
        .join(""),
    ),
  };
}

/** How much of a weapon is under rust at its age. */
export const rustOf = (age: number | undefined): number =>
  age === undefined || age < 12 ? 0 : Math.min(0.88, 0.1 + age / 130);

/** Painted iron rusts through its paint: the green of a grenade goes brown as well. */
export const paintOf = (template: ItemTemplate | undefined): readonly string[] =>
  ordnanceOf(template) ? ["plant"] : [];

/** What is said about the rust on a weapon or a charge, when there is any. */
export function rustWords(
  text: Translator,
  template: ItemTemplate,
  item: Readonly<ItemInstance>,
): string | undefined {
  const charge = ordnanceOf(template);
  if (charge) {
    const stage = wearStage(ageOf(item));
    return stage ? text.t(`ui.rust.${charge}.${stage}`) : undefined;
  }
  const stage = "weapon" in template ? rustStage(ageOf(item)) : 0;
  return stage
    ? text.t(`ui.rust.${template.kind === "ranged" ? "gun" : "blade"}.${stage}`)
    : undefined;
}

const CONDITION_TONES = ["ok", "text", "warn", "rustBody", "danger"] as const;

/** The state of a thing in one word or two, colored from new to scrap. */
export function conditionOf(
  text: Translator,
  template: ItemTemplate,
  item: Readonly<ItemInstance>,
): { readonly text: string; readonly tone: ColorId } | undefined {
  const family = ordnanceOf(template)
    ? "charge"
    : "weapon" in template
      ? template.kind === "ranged"
        ? "gun"
        : "blade"
      : undefined;
  if (!family) {
    return;
  }
  const stage = wearStage(ageOf(item));
  const subject = { kind: "nounKey", key: template.nameKey } as const;
  return {
    text: text.t(`ui.condition.${family}.${stage}`, { item: subject }),
    tone: CONDITION_TONES[stage],
  };
}

/** Said plainly when the rust has made a gun or a charge useless for what it was made for. */
export function uselessWords(
  text: Translator,
  template: ItemTemplate,
  item: Readonly<ItemInstance>,
): string | undefined {
  if (ageOf(item) < SEIZED_AGE) {
    return;
  }
  const charge = ordnanceOf(template);
  if (charge) {
    return text.t(`ui.useless.${charge}`);
  }
  return template.kind === "ranged" ? text.t("ui.useless.gun") : undefined;
}

/** The state of a thing in a word for a list row; nothing for a new one. */
export function shortConditionOf(
  text: Translator,
  template: ItemTemplate,
  item: Readonly<ItemInstance>,
): { readonly text: string; readonly tone: ColorId } | undefined {
  const charge = !!ordnanceOf(template);
  if (!charge && !("weapon" in template)) {
    return;
  }
  const stage = wearStage(ageOf(item));
  if (!stage) {
    return;
  }
  const subject = { kind: "nounKey", key: template.nameKey } as const;
  return {
    text: text.t(`ui.condition.short.${charge ? "charge" : "iron"}.${stage}`, { item: subject }),
    tone: CONDITION_TONES[stage],
  };
}
