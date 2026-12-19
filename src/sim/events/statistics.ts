import type { CoreState } from "../state/state";
import type { DamageCause } from "../state/statistics";
import type { GameEvent } from "./event";

export function recordStatistics(core: CoreState, event: GameEvent): void {
  const { playerId, statistics } = core;
  if (event.type === "actorMoved" && event.actor === playerId && event.walked) {
    statistics.steps += 1;
  } else if (event.type === "doorOpened" && event.actor === playerId) {
    statistics.doors += 1;
  } else if (event.type === "shotFired" && event.actor === playerId) {
    const shots = (statistics.shots[event.weapon] ??= { fired: 0, hit: 0 });
    shots.fired += 1;
    shots.hit += Number(event.hit === true);
  } else if (event.type === "itemUsed" && event.actor === playerId) {
    statistics.itemsUsed[event.item] = (statistics.itemsUsed[event.item] ?? 0) + event.count;
  } else if (event.type === "actorDied") {
    const creature = event.fallen.templateId;
    if (event.actor === playerId) {
      statistics.death = event.cause ?? { kind: "attack" };
    } else if (event.killer === playerId && creature) {
      statistics.kills[creature] = (statistics.kills[creature] ?? 0) + 1;
      const health = event.maximumHealth ?? 0;
      if (!statistics.strongest || health > statistics.strongest.health) {
        statistics.strongest = { creature, health };
      }
    }
  } else if (event.type === "damageTaken") {
    recordDamage(event.actor, event.target.id, event.hpLost ?? event.amount, {
      kind: "attack",
      ...(event.attacker.templateId && { creature: event.attacker.templateId }),
      ...(event.weapon && { weapon: event.weapon }),
    });
  } else if (event.type === "blastDamage") {
    recordDamage(event.actor, event.subject.id, event.hpLost ?? event.amount, event.cause);
  } else if (event.type === "effectDamage") {
    recordDamage(event.source, event.subject.id, event.hpLost ?? event.amount, {
      kind: "effect",
      id: event.cause,
    });
  }

  function recordDamage(
    source: number | undefined,
    target: number,
    amount: number,
    cause: DamageCause,
  ): void {
    if (target === playerId) {
      statistics.damageTaken += amount;
    } else if (source === playerId) {
      statistics.damageDealt += amount;
      if (amount > (statistics.strongestHit?.amount ?? 0)) {
        statistics.strongestHit = { amount, cause };
      }
    }
  }
}
