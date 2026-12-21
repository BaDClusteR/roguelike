import { fittingsOn } from "../sim/rules/fittings";
import type { ItemInstance } from "../sim/state/items";
import type { ContentRegistry } from "../sim/templates";

const SLOT_ORDER = ["muzzle", "magazine"] as const;

/** The rows of an item's picture: a gun with its parts on has a picture of its own. */
export function itemPictureRows(
  content: ContentRegistry,
  item: Pick<ItemInstance, "templateId" | "fittings">,
): readonly string[] | undefined {
  const pictures = content.pictures;
  if (item.fittings?.length) {
    const parts = [...fittingsOn(content, item)]
      .sort((a, b) => SLOT_ORDER.indexOf(a.fitting.slot) - SLOT_ORDER.indexOf(b.fitting.slot))
      .map(({ templateId }) => templateId);
    const rows = pictures?.fitted?.[[item.templateId, ...parts].join("+")];
    if (rows) {
      return rows;
    }
  }
  return pictures?.items[item.templateId];
}
