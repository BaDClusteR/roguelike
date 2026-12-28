import type { FactionId, TemplateId } from "../core/ids";
import type { GameEvent } from "../events/event";
import type { DeepReadonly } from "../state/readonly";
import type { CoreState } from "../state/state";
import type { ContentRegistry } from "../templates";

/** What a group holds for or against the Courier: a deed with its victim, or words of a talk. */
export type DealingReason =
  | { readonly type: "attack" | "kill"; readonly who?: TemplateId }
  | { readonly type: "words"; readonly textKey: string };

export interface Dealing {
  readonly at: number;
  readonly delta: number;
  readonly reason: DealingReason;
}

/** The older ones are forgotten. */
export const DEALINGS_LIMIT = 12;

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

/** The Courier has had to do with somebody of the group, for good or for bad. */
export function isMet(
  core: DeepReadonly<Pick<CoreState, "factions" | "dealings">>,
  faction: FactionId,
): boolean {
  return core.dealings?.[faction] !== undefined || core.factions?.[faction] !== undefined;
}

function remember(core: CoreState, faction: FactionId, delta: number, reason: DealingReason): void {
  const dealings = ((core.dealings ??= {})[faction] ??= []);
  dealings.push({ at: core.time, delta, reason });
  dealings.splice(0, dealings.length - DEALINGS_LIMIT);
}

export function setReputation(
  core: CoreState,
  faction: FactionId,
  value: number,
  reason?: DealingReason,
): GameEvent[] {
  const before = reputation(core, faction);
  const after = Math.max(MIN_REPUTATION, Math.min(value, MAX_REPUTATION));
  if (before === after) {
    return [];
  }
  (core.factions ??= {})[faction] = after;
  if (reason) {
    remember(core, faction, after - before, reason);
  }
  return [
    { type: "reputationChanged", actor: core.playerId, at: core.time, faction, before, after },
  ];
}
