import type { DialogCommand, TurnCommand } from "../commands/command";
import type { EntityId } from "./ids";
import type { Actor, Entity } from "../state/state";

export const TICKS_PER_SECOND = 100;
export const TICKS_PER_MINUTE = 60 * TICKS_PER_SECOND;

export const ACTION_COST = {
  talk: TICKS_PER_SECOND,
  callWalkie: TICKS_PER_SECOND,
  dialogChoose: TICKS_PER_SECOND,
  endInteraction: 0,
  move: TICKS_PER_SECOND,
  swap: TICKS_PER_SECOND,
  wait: TICKS_PER_SECOND,
  shout: TICKS_PER_SECOND,
  rest: TICKS_PER_MINUTE,
  sleep: 0,
  toggleLight: 30,
  attack: TICKS_PER_SECOND,
  aim: TICKS_PER_SECOND,
  prepareAttack: TICKS_PER_SECOND,
  releaseAttack: TICKS_PER_SECOND,
  fire: 90,
  throw: TICKS_PER_SECOND,
  disarm: 3 * TICKS_PER_SECOND,
  reload: 210,
  unload: 90,
  fit: 2 * TICKS_PER_SECOND,
  unfit: 2 * TICKS_PER_SECOND,
  copyBadges: TICKS_PER_SECOND,
  pickUp: 30,
  drop: 40,
  equip: 60,
  unequip: 50,
  use: 80,
  usePsi: 100,
  spendSkillPoint: 0,
  interact: 70,
  openDoor: 70,
  closeDoor: 70,
  forceDoor: 140,
} as const satisfies Record<TurnCommand["type"] | DialogCommand["type"], number>;

export function actionCost(
  type: TurnCommand["type"],
  speed: number,
  base: number = ACTION_COST[type],
): number {
  return base === 0 ? 0 : Math.max(1, Math.round((base * 100) / speed));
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
