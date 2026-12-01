import { FRIENDLY_REPUTATION, HOSTILE_REPUTATION, reputation } from "./reputation";
import type { DeepReadonly } from "../state/readonly";
import type { CoreState, Entity } from "../state/state";
import type { Attitude, ContentRegistry } from "../templates";

type Relations = Pick<Entity, "id" | "faction"> & {
  readonly hostileTo?: readonly number[];
  readonly combat?: { readonly morale?: string };
};

type RelationState = DeepReadonly<Pick<CoreState, "playerId" | "factions">>;

export function attitude(
  content: ContentRegistry,
  a: Relations,
  b: Relations,
  core?: RelationState,
): Attitude {
  if (a.combat?.morale === "surrender" || b.combat?.morale === "surrender") {
    return "neutral";
  }
  if (a.hostileTo?.includes(b.id)) {
    return "hostile";
  }
  if (!a.faction || !b.faction) {
    return "neutral";
  }
  const base =
    content.relations?.[a.faction]?.[b.faction] ??
    (a.faction === b.faction ? "friendly" : "neutral");
  if (
    core &&
    base !== "hostile" &&
    a.id !== b.id &&
    (a.id === core.playerId || b.id === core.playerId)
  ) {
    const standing = reputation(core, a.id === core.playerId ? b.faction : a.faction);
    if (standing <= HOSTILE_REPUTATION) {
      return "hostile";
    }
    if (standing >= FRIENDLY_REPUTATION) {
      return "friendly";
    }
  }
  return base;
}

export function areHostile(
  content: ContentRegistry,
  a: Relations,
  b: Relations,
  core?: RelationState,
): boolean {
  return attitude(content, a, b, core) === "hostile" || attitude(content, b, a, core) === "hostile";
}
