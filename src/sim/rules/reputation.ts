import type { FactionId } from "../core/ids";
import type { GameEvent } from "../events/event";
import type { DeepReadonly } from "../state/readonly";
import type { CoreState } from "../state/state";
import type { ContentRegistry } from "../templates";

export const MIN_REPUTATION = -100;
export const MAX_REPUTATION = 100;
export const HOSTILE_REPUTATION = -30;
export const FRIENDLY_REPUTATION = 30;

export function isKnownFaction(content: ContentRegistry, value: unknown): value is FactionId {
  return (
    typeof value === "string" &&
    value.startsWith("faction.") &&
    Object.hasOwn(content.factionNames ?? {}, value)
  );
}

export function reputation(
  core: DeepReadonly<Pick<CoreState, "factions">>,
  faction: FactionId,
): number {
  return core.factions?.[faction] ?? 0;
}

export function setReputation(core: CoreState, faction: FactionId, value: number): GameEvent[] {
  const before = reputation(core, faction);
  const after = Math.max(MIN_REPUTATION, Math.min(value, MAX_REPUTATION));
  if (before === after) {
    return [];
  }
  (core.factions ??= {})[faction] = after;
  return [
    { type: "reputationChanged", actor: core.playerId, at: core.time, faction, before, after },
  ];
}
