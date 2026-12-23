import { isSeized } from "../rules/rust";
import type { TurnCommand } from "../commands/command";
import type { Trace } from "../core/diagnostics";
import type { Direction, Point } from "../core/geometry";
import { chebyshevDistance, DIRECTIONS, step } from "../core/geometry";
import type { GridSize } from "../core/grid";
import { cellIndex, cellPoint } from "../core/grid";
import type { EntityId } from "../core/ids";
import type { Rng } from "../core/rng";
import { TICKS_PER_SECOND } from "../core/time";
import {
  effectiveRange,
  effectiveStats,
  maximumHealth,
  meleeScore,
  meleeWeapon,
} from "../rules/combat";
import { ammoAvailable, heldGun, slotItem } from "../rules/items";
import type { LineOfFire } from "../rules/line-of-fire";
import { distanceMap, findPath } from "../rules/pathfinding";
import { merchantTemplate } from "../rules/trade";
import { areHostile, attitude } from "../rules/relations";
import { canGrip, woundPenalties } from "../rules/wounds";
import type { DeepReadonly } from "../state/readonly";
import type { Actor, BrainMemory, Entity, GameView } from "../state/state";
import type { Behavior, BrainProfile, ContentRegistry } from "../templates";
import type { ScheduleEntry } from "../world/schedule";
import { planTactics } from "./tactics";
import type { Tactic, TacticalPlan, TacticsContext } from "./tactics";
import type { Activity } from "../state/state";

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
  obscuredBySmoke?: (point: Point) => boolean,
  trespasser?: EntityId,
  priority?: (enemy: DeepReadonly<Entity>) => readonly [number, number],
): Observation {
  const { position, brain } = actor;
  if (!position || !brain) {
    return { memory: {} };
  }
  let target: Target | undefined;
  let distance = Infinity;
  let tier = -1;
  let defendedDistance = Infinity;
  const hostile = (entity: DeepReadonly<Entity>) =>
    actor.companion || entity.companion
      ? areHostile(content, actor, entity, state.core, state.location.entities)
      : attitude(content, actor, entity, state.core, state.location.entities) === "hostile";
  for (const entity of Object.values(state.location.entities)) {
    if (entity.id === actor.id || !entity.actor || !entity.position || !entity.health) {
      continue;
    }
    const range = chebyshevDistance(position, entity.position);
    const [nextTier, nextDefendedDistance] = priority?.(entity) ?? [0, 0];
    if (entity.id !== trespasser && nextTier === 0 && !hostile(entity)) {
      continue;
    }
    if (
      nextTier < tier ||
      (nextTier === tier &&
        (nextDefendedDistance > defendedDistance ||
          (nextDefendedDistance === defendedDistance &&
            (range > distance || (range === distance && target && entity.id >= target.id)))))
    ) {
      continue;
    }
    const seen = { id: entity.id, position: entity.position };
    if (canSee(seen)) {
      target = seen;
      distance = range;
      tier = nextTier;
      defendedDistance = nextDefendedDistance;
    }
  }
  if (target) {
    return { target, memory: { targetId: target.id, lastSeenAt: { ...target.position } } };
  }

  const { targetId, lastSeenAt, lostInSmokeAt } = brain.memory;
  const remembered = targetId === undefined ? undefined : state.location.entities[targetId];
  if (
    remembered &&
    lastSeenAt &&
    chebyshevDistance(position, lastSeenAt) > 0 &&
    hostile(remembered)
  ) {
    if (obscuredBySmoke?.(lastSeenAt)) {
      const since = lostInSmokeAt ?? state.core.time;
      if (state.core.time - since >= 3 * TICKS_PER_SECOND) {
        return { memory: {} };
      }
      return { memory: { targetId, lastSeenAt, lostInSmokeAt: since } };
    }
    return { memory: { targetId, lastSeenAt } };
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
  readonly blastDanger?: (point: Point) => boolean;
  readonly throwExplosive?: (point: Point) => TurnCommand | undefined;
  readonly canPrepare?: (point: Point) => boolean;
  readonly resupply?: (safe: (point: Point) => boolean) => TurnCommand | undefined;
  readonly playerPosition?: Point;
  readonly leader?: Point;
  readonly cover?: Point;
  readonly seeksCover?: boolean;
  readonly guarded?: Point;
  readonly post?: { readonly point: Point; readonly radius: number };
  readonly challenge?: { readonly key: string; readonly warned: boolean };
  readonly followDistance?: number;
  readonly isDoor?: (point: Point) => boolean;
  readonly flareThreat?: Point;
  readonly activity?: Activity;
  readonly canShootAt?: (point: Point) => boolean;
  readonly tactics?: Omit<
    TacticsContext,
    "actor" | "position" | "grid" | "canEnter" | "armed" | "canShoot"
  >;
  readonly onTactics?: (plan: TacticalPlan) => void;
  readonly onBehavior?: (
    behavior: Behavior | Tactic | "equip" | "avoidDanger" | "activity" | "diversion",
  ) => void;
  readonly schedule?: {
    readonly activity: ScheduleEntry["activity"];
    readonly cells: readonly Point[];
  };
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
    followLeader(context) {
      const { leader, position, actor, content, grid, canEnter, observation, isDoor } = context;
      if (!leader || !content.party) {
        return;
      }
      const distance = context.followDistance ?? content.party.distance;
      const nearby =
        chebyshevDistance(position, leader) <= distance &&
        distanceMap(
          grid,
          leader,
          (point) => canEnter(point) && !context.closedDoor?.(point),
          distance,
        ).has(cellIndex(position, grid.width));
      if (!nearby) {
        const direction = approach(context, leader, true);
        if (direction) {
          return { type: "move", actor: actor.id, direction };
        }
      }
      if (isDoor?.(position) && !observation.target) {
        const clear = DIRECTIONS.find((dir) => {
          const point = step(position, dir);
          return canEnter(point) && !isDoor(point) && chebyshevDistance(point, leader) <= distance;
        });
        if (clear) {
          return { type: "move", actor: actor.id, direction: clear };
        }
      }
      return observation.target ? undefined : { type: "wait", actor: actor.id };
    },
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
    fearLight(context) {
      const { actor, flareThreat } = context;
      if (flareThreat) {
        const direction = escapeDirection(context, flareThreat);
        return direction
          ? { type: "move", actor: actor.id, direction }
          : { type: "wait", actor: actor.id };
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
    rangedAttack({ actor, content, observation, position, gun, shotFrom, canEnter, canShootAt }) {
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
        if (
          chebyshevDistance(from, target.position) > weapon.range ||
          canShootAt?.(from) === false
        ) {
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
          // Every shot takes the aim off: it is worth taking only to reach farther.
          distance > reach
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
      const { actor, content, observation, profile, seeksCover } = context;
      const { lastSeenAt } = observation.memory;
      if (
        !observation.target &&
        lastSeenAt &&
        !seeksCover &&
        (actor.health?.hp ?? 0) >=
          (maximumHealth(content, actor) ?? 1) * Math.max(profile.fleeBelow, 0.25) &&
        !woundPenalties(content, actor).some(({ noChase }) => noChase)
      ) {
        const direction = approach(context, lastSeenAt, false);
        if (direction) {
          return { type: "move", actor: actor.id, direction };
        }
      }
    },
    investigateNoise(context) {
      const { actor, observation } = context;
      const noise = observation.memory.noise;
      if (!noise) {
        return;
      }
      if (noise.reaction === "alarm" && !noise.alarmed) {
        return { type: "shout", actor: actor.id, alarm: true };
      }
      if (observation.target && noise.reaction !== "flee") {
        return;
      }
      const direction =
        noise.reaction === "flee"
          ? escapeDirection(context, noise.position)
          : noise.checkingSince === undefined
            ? approach(context, noise.position, true)
            : undefined;
      return direction
        ? { type: "move", actor: actor.id, direction }
        : { type: "wait", actor: actor.id };
    },
    throwExplosive({ observation, throwExplosive }) {
      if (observation.target) {
        return throwExplosive?.(observation.target.position);
      }
    },
    followSchedule(context) {
      const { actor, position, schedule, canEnter, rng } = context;
      if (!schedule?.cells.length) {
        return;
      }
      const inArea = (point: Point) =>
        schedule.cells.some(({ x, y }) => x === point.x && y === point.y);
      if (inArea(position)) {
        if (schedule.activity === "wander") {
          const steps = DIRECTIONS.filter((direction) => {
            const point = step(position, direction);
            return inArea(point) && canEnter(point);
          });
          if (steps.length) {
            return { type: "move", actor: actor.id, direction: rng.pick(steps) };
          }
        }
        return { type: "wait", actor: actor.id };
      }
      const destinations = schedule.cells
        .filter(canEnter)
        .sort((a, b) => chebyshevDistance(position, a) - chebyshevDistance(position, b));
      for (const destination of destinations) {
        const direction = approach(context, destination, false);
        if (direction) {
          return { type: "move", actor: actor.id, direction };
        }
      }
      return { type: "wait", actor: actor.id };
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
    if (context.blastDanger?.(from)) {
      const { grid, canEnter, blastDanger } = context;
      const escape = [...distanceMap(grid, from, canEnter, 9).keys()]
        .map((index) => cellPoint(index, grid.width))
        .find((point) => !blastDanger(point) && !context.danger?.(point));
      const direction = escape && findPath(grid, from, escape, canEnter, PATH_LIMIT)?.[0];
      if (direction) {
        reportBehavior(context, "avoidDanger");
        const target = step(from, direction);
        return profile.opensDoors && context.closedDoor?.(target)
          ? { type: "openDoor", actor: actor.id, target }
          : { type: "move", actor: actor.id, direction };
      }
    }
    if (actor.combat?.preparation && !context.flareThreat) {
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
      return { type: "wait", actor: actor.id };
    }
    if (context.challenge && !context.observation.target) {
      reportBehavior(context, "guardTerritory");
      return context.challenge.warned
        ? { type: "wait", actor: actor.id }
        : { type: "shout", actor: actor.id, warning: context.challenge.key };
    }
    const escapeLight = behaviors.fearLight(battle);
    if (escapeLight) {
      reportBehavior(context, "fearLight");
      return escapeLight;
    }
    if (actor.combat?.morale === "flee") {
      // Nowhere left to run and the enemy right here: a cornered animal bites.
      return (
        behaviors.flee(battle) ?? behaviors.meleeAttack(battle) ?? { type: "wait", actor: actor.id }
      );
    }
    const noise = context.observation.memory.noise;
    if (noise?.reaction === "flee" || (noise?.reaction === "alarm" && !noise.alarmed)) {
      const response = behaviors.investigateNoise(battle);
      if (response) {
        reportBehavior(context, "investigateNoise");
        return response;
      }
    }
    const target = context.observation.target;
    if (target && context.seeksCover) {
      const cover = context.cover;
      const nearby = cover
        ? DIRECTIONS.filter((direction) => {
            const point = step(from, direction);
            return (
              canEnter(point) &&
              chebyshevDistance(point, target.position) > chebyshevDistance(from, target.position)
            );
          }).sort(
            (a, b) =>
              chebyshevDistance(step(from, a), cover) - chebyshevDistance(step(from, b), cover),
          )
        : [];
      const direction = nearby[0] ?? escapeDirection(battle, target.position);
      if (direction) {
        reportBehavior(context, "flee");
        return openDoorIfNeeded(battle, { type: "move", actor: actor.id, direction });
      }
    }
    const diversion = context.observation.memory.diversion;
    if (!target && diversion) {
      const direction = approach(battle, diversion.point, false);
      reportBehavior(context, "diversion");
      return direction
        ? { type: "move", actor: actor.id, direction }
        : { type: "wait", actor: actor.id };
    }
    if (!target && !noise && !context.observation.memory.lastSeenAt && !context.leader) {
      const duty = behaviors.followSchedule(battle);
      if (duty) {
        reportBehavior(context, "followSchedule");
        return openDoorIfNeeded(battle, duty);
      }
      if (context.guarded && chebyshevDistance(from, context.guarded) > 2) {
        const direction = approach(battle, context.guarded, true);
        if (direction) {
          reportBehavior(context, "followLeader");
          return openDoorIfNeeded(battle, { type: "move", actor: actor.id, direction });
        }
      } else if (context.post && !context.guarded) {
        const { point, radius } = context.post;
        if (chebyshevDistance(from, point) > radius) {
          const direction = approach(battle, point, radius > 0);
          if (direction) {
            reportBehavior(context, "followSchedule");
            return openDoorIfNeeded(battle, { type: "move", actor: actor.id, direction });
          }
        }
        return { type: "wait", actor: actor.id };
      }
    }
    const held = heldGun(content, actor);
    const gun =
      held &&
      !isSeized(held.item) &&
      (held.item.loaded || ammoAvailable(actor, held.template.weapon.ammo))
        ? held
        : undefined;
    let holdPosition = false;
    if (profile.tactics && context.tactics && !context.leader && (!noise || target)) {
      const tactical = planTactics(profile.tactics, {
        ...context.tactics,
        actor: actor.id,
        grid: context.grid,
        position: from,
        canEnter,
        armed: !!gun,
        canShoot: (point) =>
          !!target &&
          !!gun &&
          context.canShootAt?.(point) !== false &&
          chebyshevDistance(point, target.position) <= gun.template.weapon.range &&
          (() => {
            const { impact } = context.shotFrom(point, target.position);
            return impact.kind === "actor" && impact.target === target.id;
          })(),
      });
      context.onTactics?.(tactical);
      if (tactical.behavior) {
        reportBehavior(context, tactical.behavior);
      }
      if (tactical.command) {
        return openDoorIfNeeded(battle, tactical.command);
      }
      holdPosition = tactical.behavior === "holdPosition" || tactical.behavior === "takeCover";
    }
    if (
      !target &&
      !noise &&
      !context.observation.memory.lastSeenAt &&
      context.activity &&
      context.activity !== "wander"
    ) {
      reportBehavior(context, "activity");
      return { type: "wait", actor: actor.id };
    }
    if (!target && profile.behaviors.includes("chase")) {
      const pursuit = behaviors.investigate(battle);
      if (pursuit) {
        reportBehavior(context, "chase");
        return openDoorIfNeeded(battle, pursuit);
      }
    }
    if (target && !actor.combat?.exposed && context.canPrepare?.(target.position)) {
      return { type: "prepareAttack", actor: actor.id, target: target.position };
    }
    let choice: number | undefined;
    const usesInventoryForCombat =
      !merchantTemplate(content, actor) && (!profile.companion || !!context.leader || !!target);
    if (
      usesInventoryForCombat &&
      profile.behaviors.includes("rangedAttack") &&
      (!gun || context.leader)
    ) {
      const ranged = actor.inventory?.items.filter((item) => {
        const template = content.items?.[item.templateId];
        return (
          template?.kind === "ranged" &&
          canGrip(content, actor, template.weapon) &&
          !isSeized(item) &&
          (item.loaded || ammoAvailable(actor, template.weapon.ammo))
        );
      });
      if (context.leader && ranged) {
        const score = (item: (typeof ranged)[number]) => {
          const template = content.items?.[item.templateId];
          return template?.kind === "ranged" ? meleeScore(template.weapon) : 0;
        };
        ranged.sort((a, b) => score(b) - score(a));
        const best = ranged[0];
        choice = best && (!gun || score(best) > score(gun.item)) ? best.id : undefined;
      } else {
        choice = ranged?.[0]?.id;
      }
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
    if (!gun && target && context.leader) {
      const supply = context.resupply?.(canEnter);
      if (supply) {
        return supply;
      }
    }
    if (!target && context.leader) {
      const worn = slotItem(actor, "body");
      const current = worn && content.items?.[worn.templateId];
      let protection = current?.kind === "armor" ? current.protection : -1;
      let armor: number | undefined;
      for (const item of actor.inventory?.items ?? []) {
        const template = content.items?.[item.templateId];
        if (template?.kind === "armor" && template.protection > protection) {
          protection = template.protection;
          armor = item.id;
        }
      }
      if (armor !== undefined) {
        reportBehavior(context, "equip");
        return { type: "equip", actor: actor.id, item: armor, slot: "body" };
      }
    }
    const territory = profile.tactics?.guardTerritory;
    const post = actor.brain?.memory.tactics?.post ?? from;
    const withinTerritory =
      territory && target && chebyshevDistance(from, post) <= territory.radius
        ? (point: Point) => canEnter(point) && chebyshevDistance(point, post) <= territory.radius
        : canEnter;
    const ready = { ...battle, canEnter: withinTerritory, gun };
    const hand = slotItem(actor, "hand");
    if (
      context.leader &&
      target &&
      !gun &&
      (!hand || content.items?.[hand.templateId]?.kind !== "melee")
    ) {
      const directions = DIRECTIONS.flatMap((direction) => {
        const point = step(from, direction);
        return canEnter(point) &&
          chebyshevDistance(point, target.position) > chebyshevDistance(from, target.position)
          ? [{ direction, point }]
          : [];
      });
      directions.sort(
        (a, b) =>
          chebyshevDistance(a.point, context.leader!) - chebyshevDistance(b.point, context.leader!),
      );
      const direction = directions[0]?.direction;
      reportBehavior(context, "flee");
      return direction
        ? openDoorIfNeeded(ready, { type: "move", actor: actor.id, direction, intent: "flee" })
        : { type: "wait", actor: actor.id };
    }
    if (
      context.leader &&
      profile.companion?.keepClose &&
      target &&
      chebyshevDistance(from, target.position) > 1 &&
      content.party &&
      chebyshevDistance(from, context.leader) > content.party.distance
    ) {
      const follow = behaviors.followLeader(ready);
      if (follow) {
        reportBehavior(context, "followLeader");
        return openDoorIfNeeded(ready, follow);
      }
    }
    if (holdPosition) {
      return (
        behaviors.rangedAttack({ ...ready, canEnter: () => false }) ?? {
          type: "wait",
          actor: actor.id,
        }
      );
    }
    for (const behavior of profile.behaviors) {
      if (
        context.leader &&
        !target &&
        !profile.behaviors.includes("followLeader") &&
        (behavior === "wander" || behavior === "idle" || behavior === "followSchedule")
      ) {
        const follow = behaviors.followLeader(ready);
        if (follow) {
          reportBehavior(context, "followLeader");
          return openDoorIfNeeded(ready, follow);
        }
      }
      const command = behaviors[behavior](ready);
      if (command) {
        reportBehavior(context, behavior);
        return openDoorIfNeeded(ready, command);
      }
    }
  }
  reportBehavior(context, "idle");
  return { type: "wait", actor: actor.id };
}

function openDoorIfNeeded(context: BehaviorContext, command: TurnCommand): TurnCommand {
  if (command.type === "move" && (context.profile.opensDoors || context.actor.companion)) {
    const target = step(context.position, command.direction);
    if (context.closedDoor?.(target)) {
      return { type: "openDoor", actor: context.actor.id, target };
    }
  }
  return command;
}

function reportBehavior(
  context: DecisionContext,
  behavior: Parameters<NonNullable<DecisionContext["onBehavior"]>>[0],
): void {
  context.onBehavior?.(behavior);
  context.trace?.("ai", () => ({
    key: "dev.trace.ai",
    params: {
      actor: context.actor.id,
      behavior: `dev.behavior.${behavior}`,
      reason: `dev.behaviorReason.${behavior}`,
    },
  }));
}
