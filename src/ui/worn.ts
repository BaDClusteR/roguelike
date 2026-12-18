import type { DeepReadonly } from "../sim/state/readonly";
import type { ContentRegistry, ItemTemplate, WearSet } from "../sim/templates";
import type { Entity } from "../sim/state/state";
import type { LookCard } from "./screens/look-card";

type Picture = NonNullable<LookCard["picture"]>;
type Armor = Extract<ItemTemplate, { kind: "armor" }>;

/** For armor without a line of its own in wear.ts. */
function ordinaryWear({
  covers = ["torso"],
  tone,
  glyph,
}: Armor): NonNullable<WearSet["items"][`item.${string}`]> {
  const torso = covers.includes("torso");
  return {
    cut: torso ? (covers.includes("arm") ? "jacket" : "vest") : "helmet",
    tones: { 1: tone ?? glyph.fg ?? "metal", 2: "soot", 3: "dim" },
  };
}

/** Puts the worn armor over a portrait: cuts and colors come from the content. */
export function wearing(
  content: ContentRegistry,
  { equipment, inventory }: DeepReadonly<Entity>,
  picture: Picture,
): Picture {
  const wear = content.looks?.wear;
  if (!wear || !equipment) {
    return picture;
  }
  const worn = new Set(Object.values(equipment));
  const armor = (inventory?.items ?? []).flatMap(({ id, templateId }) => {
    const template = worn.has(id) ? content.items?.[templateId] : undefined;
    return template?.kind === "armor" ? [wear.items[templateId] ?? ordinaryWear(template)] : [];
  });
  return armor.reduce<Picture>(({ rows, tones }, { cut, tones: paint }, layer) => {
    // Each layer gets letters of its own: the ones of the portrait stay as they are.
    const letter = (part: string) => String.fromCodePoint(0x2460 + layer * 3 + Number(part));
    const pattern = wear.cuts[cut];
    return {
      rows: rows.map((row, y) =>
        [...row]
          .map((dot, x) => {
            const part = pattern[y]?.[x] ?? ".";
            return part === "." ? dot : part === "_" ? "." : letter(part);
          })
          .join(""),
      ),
      tones: {
        ...tones,
        ...Object.fromEntries(Object.entries(paint).map(([part, role]) => [letter(part), role])),
      },
    };
  }, picture);
}
