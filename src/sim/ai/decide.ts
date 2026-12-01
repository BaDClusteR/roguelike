import type { TurnCommand } from "../commands/command";
import type { Trace } from "../core/diagnostics";
import type { Direction, Point } from "../core/geometry";
import { chebyshevDistance, DIRECTIONS, step } from "../core/geometry";
import type { GridSize } from "../core/grid";
import { cellIndex } from "../core/grid";
import type { EntityId } from "../core/ids";
import type { Rng } from "../core/rng";
import {
  effectiveRange,
  effectiveStats,
  maximumHealth,
  meleeScore,
  meleeWeapon,
} from "../rules/combat";
import { ammoAvailable, heldGun } from "../rules/items";
import type { LineOfFire } from "../rules/line-of-fire";
import { distanceMap, findPath } from "../rules/pathfinding";
import { merchantTemplate } from "../rules/trade";
import { attitude } from "../rules/relations";
import { canGrip, woundPenalties } from "../rules/wounds";
import type { DeepReadonly } from "../state/readonly";
import type { Actor, BrainMemory, GameView } from "../state/state";
import type { Behavior, BrainProfile, ContentRegistry } from "../templates";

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
      attitude(content, actor, entity, state.core) !== "hostile"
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
    attitude(content, actor, remembered, state.core) === "hostile"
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
  readonly closedDoor?: (point: Point) => boolean;
  readonly danger?: (point: Point) => boolean;
  readonly canPrepare?: (point: Point) => boolean;
  readonly playerPosition?: Point;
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
    useItem({ actor, content, observation }) {
      if (!observation.target) {
        return;
      }
      const item = actor.inventory?.items.find(({ templateId }) => {
        const template = content.items?.[templateId];
        return (
          template?.kind === "misc" &&
          template.use?.inCombat &&
          !template.use.effects.some(
            (effect) =>
              effect.type === "effect" &&
              actor.effects?.some((active) => active.effectId === effect.effectId),
          )
        );
      });
      if (item) {
        return { type: "use", actor: actor.id, item: item.id };
      }
    },
    flee(context) {
      const { actor, content, observation, profile } = context;
      const maxHp = maximumHealth(content, actor);
      if (
        actor.combat?.morale !== "flee" &&
        (!observation.target ||
          !actor.health ||
          !maxHp ||
          actor.health.hp >= maxHp * profile.fleeBelow)
      ) {
        return;
      }
      const threat =
        observation.target?.position ?? observation.memory.lastSeenAt ?? context.playerPosition;
      const direction = threat && escapeDirection(context, threat);
      if (direction) {
        return { type: "move", actor: actor.id, direction, intent: "flee" };
      }
    },
    keepDistance(context) {
      const { actor, content, observation, position, gun, profile } = context;
      const target = observation.target;
      if (
        !gun ||
        woundPenalties(content, actor).some(({ noChase }) => noChase) ||
        !target ||
        chebyshevDistance(position, target.position) >=
          (gun.template.weapon.effectiveRange !== undefined
            ? effectiveRange(effectiveStats(content, actor), gun.template.weapon)
            : (profile.preferredRange ?? 0))
      ) {
        return;
      }
      const direction = escapeDirection(context, target.position);
      if (direction) {
        return { type: "move", actor: actor.id, direction };
      }
    },
    rangedAttack({ actor, content, observation, position, gun, shotFrom, canEnter }) {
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
      const canReposition = !woundPenalties(content, actor).some(({ noChase }) => noChase);
      const hasShot = (from: Point) => {
        if (chebyshevDistance(from, target.position) > weapon.range) {
          return false;
        }
        const { impact } = shotFrom(from, target.position);
        return impact.kind === "actor" && impact.target === target.id;
      };
      if (hasShot(position)) {
        const distance = chebyshevDistance(position, target.position);
        const previous = actor.brain?.memory.lastSeenAt;
        const aim = actor.combat?.aim;
        const stacks = aim?.target === target.id ? aim.stacks : 0;
        const reach = effectiveRange(effectiveStats(content, actor), weapon, stacks);
        if (
          weapon.aimCost &&
          distance >= 3 &&
          previous &&
          distance >= chebyshevDistance(position, previous) &&
          stacks < 2 &&
          (stacks === 0 || distance > reach)
        ) {
          return { type: "aim", actor: actor.id, target: target.id };
        }
        if (
          canReposition &&
          weapon.effectiveRange !== undefined &&
          stacks === 2 &&
          distance > reach
        ) {
          const direction = DIRECTIONS.find((direction) => {
            const point = step(position, direction);
            return (
              canEnter(point) &&
              chebyshevDistance(point, target.position) < distance &&
              hasShot(point)
            );
          });
          if (direction) {
            return { type: "move", actor: actor.id, direction };
          }
        }
        return { type: "fire", actor: actor.id, target: target.id };
      }
      if (!canReposition) {
        return;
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
      if (target && woundPenalties(context.content, context.actor).some(({ noChase }) => noChase)) {
        return { type: "wait", actor: context.actor.id };
      }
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
    const from = actor.position;
    if (actor.combat?.preparation) {
      return { type: "releaseAttack", actor: actor.id };
    }
    const safeDirections = context.danger
      ? DIRECTIONS.filter((direction) => {
          const point = step(from, direction);
          return context.canEnter(point) && !context.danger?.(point);
        })
      : [];
    if (context.danger?.(from)) {
      const escape = safeDirections.find(
        (direction) => !context.closedDoor?.(step(from, direction)),
      );
      if (escape) {
        return { type: "move", actor: actor.id, direction: escape };
      }
    }
    const canEnter = (point: Point) =>
      context.canEnter(point) && (!safeDirections.length || !context.danger?.(point));
    const battle = { ...context, canEnter, position: from, profile, gun: undefined };
    if (actor.combat?.morale === "surrender") {
      const player = context.playerPosition;
      const direction =
        player && chebyshevDistance(from, player) > 1 && escapeDirection(battle, player);
      return direction
        ? { type: "move", actor: actor.id, direction }
        : { type: "wait", actor: actor.id };
    }
    if (actor.combat?.morale === "flee") {
      return behaviors.flee(battle) ?? { type: "wait", actor: actor.id };
    }
    const target = context.observation.target;
    if (target && !actor.combat?.exposed && context.canPrepare?.(target.position)) {
      return { type: "prepareAttack", actor: actor.id, target: target.position };
    }
    const held = heldGun(content, actor);
    const gun =
      held && (held.item.loaded || ammoAvailable(actor, held.template.weapon.ammo))
        ? held
        : undefined;
    let choice: number | undefined;
    const usesInventoryForCombat = !merchantTemplate(content, actor);
    if (usesInventoryForCombat && profile.behaviors.includes("rangedAttack") && !gun) {
      const ranged = actor.inventory?.items.find((item) => {
        const template = content.items?.[item.templateId];
        return (
          template?.kind === "ranged" &&
          canGrip(content, actor, template.weapon) &&
          (item.loaded || ammoAvailable(actor, template.weapon.ammo))
        );
      });
      choice = ranged?.id;
    }
    if (usesInventoryForCombat && !gun && choice === undefined) {
      let bestScore = meleeScore(meleeWeapon(content, actor));
      for (const item of actor.inventory?.items ?? []) {
        const template = content.items?.[item.templateId];
        if (template?.kind !== "melee" || !canGrip(content, actor, template.weapon)) {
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
    const ready = { ...battle, gun };
    for (const behavior of profile.behaviors) {
      const command = behaviors[behavior](ready);
      if (command) {
        reportBehavior(context, behavior);
        if (command.type === "move" && profile.opensDoors) {
          const target = step(actor.position, command.direction);
          if (context.closedDoor?.(target)) {
            return { type: "openDoor", actor: actor.id, target };
          }
        }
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
