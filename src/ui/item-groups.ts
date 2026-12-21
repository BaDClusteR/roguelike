import type { ItemTemplateId } from "../sim/state/items";
import type { ContentRegistry, ItemTemplate } from "../sim/templates";

/** The parts of a list of things, in the order they are shown in. */
export const itemGroups = [
  "equipped",
  "melee",
  "armor",
  "ammo",
  "medicine",
  "food",
  "misc",
] as const;
export type ItemGroup = (typeof itemGroups)[number];

/** Tells which part of a list a thing belongs to, unless it is worn or held. */
export function itemSorter(content: ContentRegistry) {
  const ammo = new Set<ItemTemplateId>(
    Object.values(content.items ?? {}).flatMap((item) =>
      item?.kind === "ranged" ? [item.weapon.ammo] : [],
    ),
  );
  return (template: ItemTemplate | undefined): ItemGroup => {
    if (!template) {
      return "misc";
    }
    if (ammo.has(template.id)) {
      return "ammo";
    }
    if (template.kind === "ranged" || template.kind === "melee") {
      return "melee";
    }
    if (template.kind === "armor") {
      return "armor";
    }
    return !template.use ? "misc" : template.use.satiety ? "food" : "medicine";
  };
}
