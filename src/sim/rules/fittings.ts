import type { ItemInstance, ItemTemplateId } from "../state/items";
import type { ContentRegistry, Fitting, ItemTemplate, RangedWeapon } from "../templates";

type Fitted = { readonly fittings?: readonly ItemTemplateId[] };

/** What a part does when screwed on, if the template is such a part. */
export function fittingOf(template: ItemTemplate | undefined): Fitting | undefined {
  return template?.kind === "misc" ? template.fitting : undefined;
}

/** The parts on a gun with their templates, skipping ids the content no longer knows. */
export function fittingsOn(
  content: ContentRegistry,
  gun: Fitted,
): readonly { readonly templateId: ItemTemplateId; readonly fitting: Fitting }[] {
  return (gun.fittings ?? []).flatMap((templateId) => {
    const fitting = fittingOf(content.items?.[templateId]);
    return fitting ? [{ templateId, fitting }] : [];
  });
}

/** Why a part does not go on this gun, or nothing when it does. */
export function fittingRefusal(
  content: ContentRegistry,
  gun: Fitted & Pick<ItemInstance, "templateId">,
  part: ItemTemplateId,
): "command.notFitting" | "command.doesNotFit" | "command.slotTaken" | undefined {
  const fitting = fittingOf(content.items?.[part]);
  if (!fitting) {
    return "command.notFitting";
  }
  if (!fitting.fits.includes(gun.templateId)) {
    return "command.doesNotFit";
  }
  if (fittingsOn(content, gun).some((on) => on.fitting.slot === fitting.slot)) {
    return "command.slotTaken";
  }
  return undefined;
}

/** Whether a set of parts can all sit on one gun at once: each fits, and no slot twice. */
export function fittedRight(
  content: ContentRegistry,
  templateId: ItemTemplateId,
  fittings: readonly ItemTemplateId[],
): boolean {
  const slots = new Set<string>();
  return fittings.every((part) => {
    const fitting = fittingOf(content.items?.[part]);
    if (!fitting?.fits.includes(templateId) || slots.has(fitting.slot)) {
      return false;
    }
    slots.add(fitting.slot);
    return true;
  });
}

/** The gun as it shoots with its parts on: more rounds, a quieter shot, a weaker bullet. */
export function fittedWeapon(
  content: ContentRegistry,
  weapon: RangedWeapon,
  gun: Fitted,
): RangedWeapon {
  const parts = fittingsOn(content, gun);
  if (!parts.length) {
    return weapon;
  }
  const sum = (key: "capacity" | "loudness" | "damage") =>
    parts.reduce((total, { fitting }) => total + (fitting[key] ?? 0), 0);
  const loudness = weapon.loudness === undefined ? undefined : weapon.loudness + sum("loudness");
  const damageBonus = (weapon.damageBonus ?? 0) + sum("damage");
  return {
    ...weapon,
    capacity: weapon.capacity + sum("capacity"),
    ...(loudness !== undefined && { loudness: Math.max(1, loudness) }),
    ...(damageBonus && { damageBonus }),
  };
}

/** The template of a gun with its parts already counted in its weapon. */
export function fittedTemplate<T extends ItemTemplate>(
  content: ContentRegistry,
  template: T,
  gun: Fitted,
): T {
  return template.kind === "ranged" && gun.fittings?.length
    ? { ...template, weapon: fittedWeapon(content, template.weapon, gun) }
    : template;
}
