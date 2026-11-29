import type { Entity } from "../state/state";
import type { Attitude, ContentRegistry } from "../templates";

type Relations = Pick<Entity, "id" | "faction"> & { readonly hostileTo?: readonly number[] };

export function attitude(content: ContentRegistry, a: Relations, b: Relations): Attitude {
  if (a.hostileTo?.includes(b.id)) {
    return "hostile";
  }
  if (!a.faction || !b.faction) {
    return "neutral";
  }
  return (
    content.relations?.[a.faction]?.[b.faction] ??
    (a.faction === b.faction ? "friendly" : "neutral")
  );
}

export function areHostile(content: ContentRegistry, a: Relations, b: Relations): boolean {
  return attitude(content, a, b) === "hostile" || attitude(content, b, a) === "hostile";
}
