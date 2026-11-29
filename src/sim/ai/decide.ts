import type { TurnCommand } from "../commands/command";
import type { Trace } from "../core/diagnostics";
import type { Direction, Point } from "../core/geometry";
import { chebyshevDistance, DIRECTIONS, step } from "../core/geometry";
import type { GridSize } from "../core/grid";
import { cellIndex } from "../core/grid";
import type { EntityId } from "../core/ids";
import type { Rng } from "../core/rng";
import { meleeScore, meleeWeapon } from "../rules/combat";
import { ammoAvailable, heldGun } from "../rules/items";
import type { LineOfFire } from "../rules/line-of-fire";
import { distanceMap, findPath } from "../rules/pathfinding";
import { attitude } from "../rules/relations";
import type { DeepReadonly } from "../state/readonly";
import type { Actor, BrainMemory, GameView } from "../state/state";
import type { Behavior, BrainProfile, ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";

interface Target {
  readonly id: EntityId;
  readonly position: Point;
}

interface Observation {
  readonly target?: Target;
  readonly memory: BrainMemory;
}

export function observeEnemies(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  actor: DeepReadonly<Actor>,
  canSee: (target: Target) => boolean,
): Observation {
  const { position, brain } = actor;
  if (!position || !brain) {
    return { memory: {} };
  }
  let target: Target | undefined;
  let distance = Infinity;
  for (const entity of Object.values(state.location.entities)) {
    if (
      entity.id === actor.id ||
      !entity.actor ||
      !entity.position ||
      !entity.health ||
      attitude(content, actor, entity) !== "hostile"
    ) {
      continue;
    }
    const range = chebyshevDistance(position, entity.position);
    if (range > distance || (range === distance && target && entity.id >= target.id)) {
      continue;
    }
    const seen = { id: entity.id, position: entity.position };
    if (canSee(seen)) {
      target = seen;
      distance = range;
    }
  }
  if (target) {
    return { target, memory: { targetId: target.id, lastSeenAt: { ...target.position } } };
  }

  const { targetId, lastSeenAt } = brain.memory;
  const remembered = targetId === undefined ? undefined : state.location.entities[targetId];
  if (
    remembered &&
    lastSeenAt &&
    chebyshevDistance(position, lastSeenAt) > 0 &&
    attitude(content, actor, remembered) === "hostile"
  ) {
    return { memory: brain.memory };
  }
  return { memory: {} };
}

interface DecisionContext {
  readonly grid: GridSize;
  readonly content: ContentRegistry;
  readonly actor: DeepReadonly<Actor>;
  readonly observation: Observation;
  readonly canEnter: (point: Point) => boolean;
  readonly shotFrom: (from: Point, to: Point) => LineOfFire;
  readonly rng: Rng;
  readonly trace?: Trace;
}

interface BehaviorContext extends DecisionContext {
  readonly position: Point;
  readonly profile: BrainProfile;
  readonly gun: ReturnType<typeof heldGun>;
}

const PATH_LIMIT = 128;
const FLEE_DEPTH = 16;

function escapeDirection(context: BehaviorContext, threat: Point): Direction | undefined {
  const { grid, position, canEnter } = context;
  const distances = distanceMap(grid, threat, canEnter, FLEE_DEPTH);
  const distance = (point: Point) => distances.get(cellIndex(point, grid.width)) ?? Infinity;
  let best = distance(position);
  let bestRange = chebyshevDistance(position, threat);
  let choice: Direction | undefined;
  for (const direction of DIRECTIONS) {
    const point = step(position, direction);
    if (!canEnter(point)) {
      continue;
    }
    const candidate = distance(point);
    const range = chebyshevDistance(point, threat);
    if (candidate > best || (candidate === best && range > bestRange)) {
      choice = direction;
      best = candidate;
      bestRange = range;
    }
  }
  return choice;
}

function approach(
  context: BehaviorContext,
  goal: Point,
  occupiedGoal: boolean,
): Direction | undefined {
  const { grid, position, canEnter } = context;
  const path = findPath(
    grid,
    position,
    goal,
    (point) => (occupiedGoal && chebyshevDistance(point, goal) === 0) || canEnter(point),
    PATH_LIMIT,
  );
  return path?.[0];
}

const behaviors: Readonly<Record<Behavior, (context: BehaviorContext) => TurnCommand | undefined>> =
  {
    flee(context) {
      const { actor, content, observation, profile } = context;
      const maxHp = creatureTemplate(content, actor.templateId)?.maxHp;
      if (
        !observation.target ||
        !actor.health ||
        !maxHp ||
        actor.health.hp >= maxHp * profile.fleeBelow
      ) {
        return;
      }
      const direction = escapeDirection(context, observation.target.position);
      if (direction) {
        return { type: "move", actor: actor.id, direction, intent: "flee" };
      }
    },
    keepDistance(context) {
      const { actor, observation, position, gun, profile } = context;
      const target = observation.target;
      if (
        !gun ||
        !target ||
        chebyshevDistance(position, target.position) >= (profile.preferredRange ?? 0)
      ) {
        return;
      }
      const direction = escapeDirection(context, target.position);
      if (direction) {
        return { type: "move", actor: actor.id, direction };
      }
    },
    rangedAttack({ actor, observation, position, gun, shotFrom, canEnter }) {
      const target = observation.target;
      if (!gun || !target) {
        return;
      }
      const {
        item,
        template: { weapon },
      } = gun;
      if (!item.loaded) {
        return { type: "reload", actor: actor.id };
      }
      const hasShot = (from: Point) => {
        if (chebyshevDistance(from, target.position) > weapon.range) {
          return false;
        }
        const { impact } = shotFrom(from, target.position);
        return impact.kind === "actor" && impact.target === target.id;
      };
      if (hasShot(position)) {
        return { type: "fire", actor: actor.id, target: target.id };
      }
      const direction = DIRECTIONS.find((direction) => {
        const next = step(position, direction);
        return canEnter(next) && hasShot(next);
      });
      if (direction) {
        return { type: "move", actor: actor.id, direction };
      }
    },
    meleeAttack({ actor, observation, position }) {
      const { target } = observation;
      if (target && chebyshevDistance(position, target.position) === 1) {
        return { type: "attack", actor: actor.id, target: target.id };
      }
    },
    chase(context) {
      const target = context.observation.target?.position;
      if (target && chebyshevDistance(context.position, target) > 1) {
        const direction = approach(context, target, true);
        if (direction) {
          return { type: "move", actor: context.actor.id, direction };
        }
      }
    },
    investigate(context) {
      const { target, memory } = context.observation;
      if (!target && memory.lastSeenAt) {
        const direction = approach(context, memory.lastSeenAt, false);
        if (direction) {
          return { type: "move", actor: context.actor.id, direction };
        }
      }
    },
    wander({ actor, position, canEnter, rng }) {
      const choices = DIRECTIONS.filter((direction) => canEnter(step(position, direction)));
      if (choices.length > 0) {
        return { type: "move", actor: actor.id, direction: rng.pick(choices) };
      }
    },
    idle({ actor }) {
      return { type: "wait", actor: actor.id };
    },
  };

export function decide(context: DecisionContext): TurnCommand {
  const { actor, content } = context;
  const profile = actor.brain ? content.brains?.[actor.brain.profileId] : undefined;
  if (actor.position && profile) {
    const held = heldGun(content, actor);
    const gun =
      held && (held.item.loaded || ammoAvailable(actor, held.template.weapon.ammo))
        ? held
        : undefined;
    let choice: number | undefined;
    if (profile.behaviors.includes("rangedAttack") && !gun) {
      const ranged = actor.inventory?.items.find((item) => {
        const template = content.items?.[item.templateId];
        return (
          template?.kind === "ranged" && (item.loaded || ammoAvailable(actor, template.weapon.ammo))
        );
      });
      choice = ranged?.id;
    }
    if (!gun && choice === undefined) {
      let bestScore = meleeScore(meleeWeapon(content, actor));
      for (const item of actor.inventory?.items ?? []) {
        const template = content.items?.[item.templateId];
        if (template?.kind !== "melee") {
          continue;
        }
        const score = meleeScore(template.weapon);
        if (score > bestScore) {
          bestScore = score;
          choice = item.id;
        }
      }
    }
    if (choice !== undefined) {
      reportBehavior(context, "equip");
      return { type: "equip", actor: actor.id, item: choice, slot: "hand" };
    }
    const ready = { ...context, position: actor.position, profile, gun };
    for (const behavior of profile.behaviors) {
      const command = behaviors[behavior](ready);
      if (command) {
        reportBehavior(context, behavior);
        return command;
      }
    }
  }
  reportBehavior(context, "idle");
  return { type: "wait", actor: actor.id };
}

function reportBehavior(context: DecisionContext, behavior: Behavior | "equip"): void {
  context.trace?.("ai", () => ({
    key: "dev.trace.ai",
    params: {
      actor: context.actor.id,
      behavior: `dev.behavior.${behavior}`,
      reason: `dev.behaviorReason.${behavior}`,
    },
  }));
}
