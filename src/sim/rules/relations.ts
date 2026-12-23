import { FRIENDLY_REPUTATION, HOSTILE_REPUTATION, reputation } from "./reputation";
import type { DeepReadonly } from "../state/readonly";
import type { CoreState, Entity } from "../state/state";
import type { Attitude, ContentRegistry } from "../templates";
import { leaderOf, sameParty } from "./party";

type Relations = Pick<Entity, "id" | "faction"> & {
  readonly companion?: { readonly leaderId: number };
  readonly hostileTo?: readonly number[];
  readonly combat?: { readonly morale?: string; readonly parley?: { readonly spared?: true } };
};

type RelationState = DeepReadonly<Pick<CoreState, "playerId" | "factions">>;
type Roster = Readonly<Partial<Record<number, Relations>>>;

export function attitude(
  content: ContentRegistry,
  a: Relations,
  b: Relations,
  core?: RelationState,
  entities?: Roster,
): Attitude {
  if (sameParty(a, b)) {
    return "friendly";
  }
  if (a.combat?.morale === "surrender" || b.combat?.morale === "surrender") {
    return "neutral";
  }
  // Mercy shown by the courier covers everyone who walks with the courier.
  if (
    core &&
    ((leaderOf(a) === core.playerId && b.combat?.parley?.spared) ||
      (leaderOf(b) === core.playerId && a.combat?.parley?.spared))
  ) {
    return "neutral";
  }
  const leaderA = entities?.[leaderOf(a)] ?? a;
  const leaderB = entities?.[leaderOf(b)] ?? b;
  if (
    a.hostileTo?.includes(b.id) ||
    a.hostileTo?.includes(leaderB.id) ||
    leaderA.hostileTo?.includes(b.id) ||
    leaderA.hostileTo?.includes(leaderB.id)
  ) {
    return "hostile";
  }
  if (!leaderA.faction || !leaderB.faction) {
    return "neutral";
  }
  const base =
    content.relations?.[leaderA.faction]?.[leaderB.faction] ??
    (leaderA.faction === leaderB.faction ? "friendly" : "neutral");
  if (
    core &&
    base !== "hostile" &&
    leaderA.id !== leaderB.id &&
    (leaderA.id === core.playerId || leaderB.id === core.playerId)
  ) {
    const standing = reputation(
      core,
      leaderA.id === core.playerId ? leaderB.faction : leaderA.faction,
    );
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
  entities?: Roster,
): boolean {
  return (
    attitude(content, a, b, core, entities) === "hostile" ||
    attitude(content, b, a, core, entities) === "hostile"
  );
}
