import { chebyshevDistance } from "../core/geometry";
import type { GameEvent } from "../events/event";
import { maximumHealth, victoryShare } from "../rules/combat";
import { slotItem } from "../rules/items";
import { areHostile, attitude } from "../rules/relations";
import { hasLineOfSight, tileAt } from "../rules/terrain";
import type { GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { combatant } from "./actor-death";
import { executeInventory } from "./inventory-turn";

const MORALE_RANGE = 4;

export function reactToMorale(
  state: GameView,
  content: ContentRegistry,
  event: GameEvent,
): GameEvent[] {
  if (
    event.type !== "damageTaken" &&
    event.type !== "actorDied" &&
    event.type !== "actorMoved" &&
    event.type !== "woundInflicted"
  ) {
    return [];
  }
  const { core, location } = state;
  const hero = location.entities[core.playerId];
  const actors = Object.values(location.entities);
  const events: GameEvent[] = [];
  for (const actor of actors) {
    const from = actor.position;
    const profile = actor.brain && content.brains?.[actor.brain.profileId]?.morale;
    if (!actor.actor || !from || !profile || profile.outcome === "hold" || actor.combat?.morale) {
      continue;
    }
    const maximum = maximumHealth(content, actor);
    const hurt =
      event.type === "damageTaken" &&
      event.quality !== "graze" &&
      event.amount > 0 &&
      event.target.id === actor.id &&
      maximum !== undefined &&
      actor.health &&
      actor.health.hp < maximum * profile.below;
    const fallen =
      event.type === "actorDied" &&
      event.faction !== undefined &&
      actor.faction === event.faction &&
      chebyshevDistance(from, event.fallen.position) <= MORALE_RANGE;
    const wounded = event.type === "woundInflicted" && event.actor === actor.id;
    const nearby = actors.filter(
      (other) =>
        other.id !== actor.id &&
        other.actor &&
        other.position &&
        chebyshevDistance(from, other.position) <= MORALE_RANGE &&
        hasLineOfSight(
          from,
          other.position,
          (point) => !tileAt(content, location, point)?.transparent,
        ),
    );
    const hostile = nearby.filter((other) =>
      areHostile(content, actor, other, state.core, state.location.entities),
    );
    const isolated =
      hostile.length >= 2 &&
      !nearby.some(
        (other) =>
          attitude(content, actor, other, state.core, state.location.entities) === "friendly",
      );
    if (!hurt && !fallen && !isolated && !wounded) {
      continue;
    }
    const combat = (actor.combat ??= {});
    const creditedHero =
      hero &&
      areHostile(content, actor, hero, state.core, state.location.entities) &&
      ((event.type === "damageTaken" && event.actor === hero.id) ||
        (event.type === "woundInflicted" && event.source === hero.id) ||
        (event.type === "actorDied" && event.killer === hero.id) ||
        hostile.some((other) => other.id === hero.id));
    combat.morale = profile.outcome;
    if (profile.outcome === "surrender") {
      combat.parley = { since: core.time };
    }
    if (profile.outcome !== "enrage") {
      delete combat.aim;
      delete combat.preparation;
    }
    if (profile.outcome === "flee" && profile.returnAfter !== undefined) {
      combat.fleeUntil = Math.min(Number.MAX_SAFE_INTEGER, core.time + profile.returnAfter);
    }
    const item = profile.outcome === "surrender" && slotItem(actor, "hand");
    if (item) {
      const drop = executeInventory(
        state,
        content,
        { ...actor, actor: actor.actor },
        { type: "drop", actor: actor.id, item: item.id },
      );
      if (drop.ok) {
        events.push(...drop.events);
      }
    }
    const xp =
      creditedHero && profile.outcome !== "enrage" && !combat.victoryAwarded
        ? victoryShare(content, actor.templateId)
        : 0;
    if (xp > 0) {
      combat.victoryAwarded = true;
    }
    events.push({
      type: "moraleChanged",
      actor: actor.id,
      at: core.time,
      subject: combatant(actor, from),
      outcome: profile.outcome,
      victor: creditedHero ? core.playerId : undefined,
      xp,
    });
  }
  return events;
}
