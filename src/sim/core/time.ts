import type { TurnCommand } from "../commands/command";
import type { EntityId } from "./ids";
import type { Actor, Entity } from "../state/state";

export const TICKS_PER_SECOND = 100;

export const ACTION_COST = {
  move: TICKS_PER_SECOND,
  wait: TICKS_PER_SECOND,
  attack: TICKS_PER_SECOND,
  fire: 90,
  reload: 210,
  pickUp: 30,
  drop: 40,
  equip: 60,
  unequip: 50,
} as const satisfies Record<TurnCommand["type"], number>;

export function actionCost(
  type: TurnCommand["type"],
  speed: number,
  base: number = ACTION_COST[type],
): number {
  return Math.max(1, Math.round((base * 100) / speed));
}

export function nextActor(entities: Readonly<Record<EntityId, Entity>>): Actor | undefined {
  let next: Actor | undefined;
  for (const entity of Object.values(entities)) {
    if (!entity.actor) {
      continue;
    }
    const time = entity.actor.nextActAt;
    if (
      !next ||
      time < next.actor.nextActAt ||
      (time === next.actor.nextActAt && entity.id < next.id)
    ) {
      next = entity as Actor;
    }
  }
  return next;
}
