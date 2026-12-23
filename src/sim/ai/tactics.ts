import type { TurnCommand } from "../commands/command";
import { CELL_FACES, chebyshevDistance, DIRECTIONS, step } from "../core/geometry";
import type { Direction, Point } from "../core/geometry";
import { cellPoint, isInBounds } from "../core/grid";
import type { GridSize } from "../core/grid";
import { distanceMap, findPath } from "../rules/pathfinding";
import type { EntityId } from "../core/ids";
import type { TacticsMemory } from "../state/state";
import type { BrainProfile } from "../templates";

export type Tactic = keyof NonNullable<BrainProfile["tactics"]>;

export interface TacticsContext {
  readonly at: number;
  readonly grid: GridSize;
  readonly actor: EntityId;
  readonly position: Point;
  readonly memory?: TacticsMemory;
  readonly target?: { readonly id: EntityId; readonly position: Point };
  readonly lastSeen?: Point;
  readonly packmates: readonly Point[];
  readonly allies: readonly Point[];
  readonly enemyArmed: boolean;
  readonly enemyBusy: boolean;
  readonly armed: boolean;
  readonly canEnter: (point: Point) => boolean;
  readonly lit: (point: Point) => boolean;
  readonly exposed: (point: Point) => boolean;
  readonly spotted: (point: Point) => boolean;
  readonly canShoot: (point: Point) => boolean;
  readonly covered: (point: Point) => boolean;
  readonly chokepoint: (point: Point) => boolean;
  readonly nearWall: (point: Point) => boolean;
}

export interface TacticalPlan {
  readonly memory: TacticsMemory;
  readonly command?: TurnCommand;
  readonly behavior?: Tactic;
  readonly forgetTarget?: true;
  readonly goal?: Point;
}

const HOVER_NEAR = 2;
const HOVER_FAR = 4;

export function planTactics(
  rules: NonNullable<BrainProfile["tactics"]>,
  context: TacticsContext,
): TacticalPlan {
  const { at, grid, actor, position, target, lastSeen, canEnter, exposed, lit } = context;
  const memory = { ...context.memory };
  const range = (point: Point, from = position) => chebyshevDistance(from, point);
  const wait = (): TurnCommand => ({ type: "wait", actor });
  const move = (direction: Direction, flee = false): TurnCommand => ({
    type: "move",
    actor,
    direction,
    ...(flee ? { intent: "flee" } : {}),
  });
  const route = (goal: Point) =>
    findPath(
      grid,
      position,
      goal,
      (point) => range(point, goal) === 0 || canEnter(point),
      128,
    )?.[0];
  const tiles = (depth: number) =>
    [...distanceMap(grid, position, canEnter, depth).keys()].map((i) => cellPoint(i, grid.width));
  const steps = () =>
    DIRECTIONS.map((direction) => ({ direction, point: step(position, direction) })).filter(
      ({ point }) => canEnter(point),
    );
  const result = (behavior: Tactic, command?: TurnCommand, goal?: Point): TacticalPlan => ({
    memory,
    behavior,
    command,
    goal,
  });
  const enemy = target?.position ?? lastSeen;
  if (!enemy) {
    delete memory.called;
  }

  if (
    rules.callForHelp &&
    target &&
    memory.called !== target.id &&
    context.allies.some((ally) => range(ally) <= rules.callForHelp!.range)
  ) {
    memory.called = target.id;
    return result("callForHelp", { type: "shout", actor });
  }

  if (rules.guardTerritory) {
    memory.post ??= { ...position };
    const { radius, warningKey } = rules.guardTerritory;
    if (!enemy || range(enemy, memory.post) > radius) {
      delete memory.warned;
      if (enemy || range(memory.post) > 0) {
        const patrol = route(memory.post);
        return {
          ...result("guardTerritory", patrol ? move(patrol) : wait(), memory.post),
          ...(enemy ? { forgetTarget: true } : {}),
        };
      }
    } else if (target && memory.warned !== target.id) {
      memory.warned = target.id;
      return result("guardTerritory", { type: "shout", actor, warning: warningKey });
    }
  }

  if (rules.pack && enemy) {
    const { rally, engage, minimum } = rules.pack;
    const near = context.packmates.filter((point) => range(point) <= rally);
    if (memory.packed && near.length + 1 < minimum) {
      const away = steps()
        .filter(({ point }) => range(enemy, point) > range(enemy))
        .sort((a, b) => range(enemy, b.point) - range(enemy, a.point))[0];
      return result("pack", away ? move(away.direction, true) : wait());
    }
    if (!memory.packed && near.length + 1 < engage) {
      // Gathers while somebody can still come.
      const ally = [...context.packmates]
        .filter((point) => range(point) > 1)
        .sort((a, b) => range(a) - range(b))[0];
      const direction = ally && route(ally);
      if (ally && direction) {
        return result("pack", move(direction), ally);
      }
      // Too few to attack and nobody to call: it hovers just out of reach, creeping closer when
      // the enemy is far and darting off when it comes near. Cornered, it bites (no plan here).
      const distance = range(enemy);
      if (distance <= HOVER_NEAR) {
        const away = steps()
          .filter(({ point }) => range(enemy, point) > distance)
          .sort((a, b) => range(enemy, b.point) - range(enemy, a.point))[0];
        if (away) {
          return result("pack", move(away.direction, true));
        }
      } else if (distance > HOVER_FAR) {
        const closer = route(enemy);
        return result("pack", closer ? move(closer) : wait(), enemy);
      } else {
        // Restless at a safe distance: a step to the side now and then.
        const aside = steps().filter(({ point }) => {
          const next = range(enemy, point);
          return next > HOVER_NEAR && next <= HOVER_FAR;
        });
        const turn = Math.floor(at / 100);
        const pick = turn % 2 === 0 && aside.length ? aside[turn % aside.length] : undefined;
        return result("pack", pick ? move(pick.direction) : wait());
      }
    } else {
      memory.packed = true;
    }
    if (target && range(enemy) > 1) {
      const around = steps().filter(({ point }) => range(enemy, point) < range(enemy));
      const flank = around.find(({ point }) =>
        context.packmates.some(
          (ally) => range(enemy, ally) <= 2 && range(ally, point) > range(ally),
        ),
      );
      if (flank) {
        return result("pack", move(flank.direction), flank.point);
      }
    }
  }

  if (rules.ambush && memory.ambush && target) {
    const { point, until } = memory.ambush;
    if (
      until > at &&
      range(target.position) > 1 &&
      range(target.position, point) <= rules.ambush.search
    ) {
      const direction = route(point);
      return result("ambush", direction ? move(direction) : wait(), point);
    }
    delete memory.ambush;
  }

  if (rules.hitAndRun && memory.retreat) {
    const { from, until } = memory.retreat;
    if (until > at && (lit(position) || exposed(position) || range(from) < 2)) {
      const escape = steps()
        .filter(({ point }) => range(from, point) > range(from))
        .sort(
          (a, b) =>
            Number(lit(a.point)) - Number(lit(b.point)) ||
            Number(exposed(a.point)) - Number(exposed(b.point)),
        )[0];
      if (escape) {
        return result("hitAndRun", move(escape.direction), escape.point);
      }
    }
    delete memory.retreat;
  }

  if (
    rules.breakLineOfFire &&
    enemy &&
    context.enemyArmed &&
    !context.armed &&
    range(enemy) > rules.breakLineOfFire.reach
  ) {
    const cover = exposed(position)
      ? tiles(rules.breakLineOfFire.search).find((point) => !exposed(point))
      : steps()
          .map(({ point }) => point)
          .find(
            (point) =>
              range(enemy, point) < range(enemy) &&
              !exposed(point) &&
              (!lit(point) || context.nearWall(point)),
          );
    const direction = cover && route(cover);
    if (direction) {
      return result("breakLineOfFire", move(direction), cover);
    }
  }

  if (rules.stalk && target && range(target.position) > 1 && !lit(position) && !context.enemyBusy) {
    const concealed = (point: Point) => !lit(point) && !context.spotted(point);
    const choice = steps().find(
      ({ point }) =>
        concealed(point) &&
        (context.spotted(position) || range(target.position, point) < range(target.position)),
    );
    return result("stalk", choice ? move(choice.direction) : wait(), choice?.point);
  }

  if (rules.ambush) {
    if (target) {
      delete memory.ambush;
    } else if (lastSeen) {
      if (!memory.ambush) {
        const corner = tiles(rules.ambush.search).find(
          (point) => range(lastSeen, point) <= 2 && !exposed(point) && context.nearWall(point),
        );
        if (corner) {
          memory.ambush = {
            point: corner,
            until: Math.min(Number.MAX_SAFE_INTEGER, at + rules.ambush.ticks),
          };
        }
      }
      if (memory.ambush) {
        const { point, until } = memory.ambush;
        if (until <= at) {
          delete memory.ambush;
          return { ...result("ambush", wait()), forgetTarget: true };
        }
        const direction = route(point);
        return result("ambush", direction ? move(direction) : wait(), point);
      }
    } else {
      delete memory.ambush;
    }
  }

  if (rules.takeCover && target && context.armed && context.enemyArmed) {
    if (context.covered(position) && context.canShoot(position)) {
      return result("takeCover", undefined, position);
    }
    // After a run it shoots for a while, or the enemy would lead it around a table forever.
    if ((memory.coverAfter ?? 0) <= at && range(target.position) > 2) {
      const cover = tiles(rules.takeCover.search).find(
        (point) => range(point) > 0 && context.covered(point) && context.canShoot(point),
      );
      const direction = cover && route(cover);
      if (direction) {
        if (range(cover) === 1) {
          memory.coverAfter = Math.min(Number.MAX_SAFE_INTEGER, at + rules.takeCover.ticks);
        }
        return result("takeCover", move(direction), cover);
      }
    }
  }

  if (rules.holdPosition && target && context.armed) {
    if (context.chokepoint(position) && context.canShoot(position)) {
      return result("holdPosition", undefined, position);
    }
    const cover = tiles(rules.holdPosition.search).find(
      (point) =>
        range(point) > 0 && !lit(point) && context.chokepoint(point) && context.canShoot(point),
    );
    const direction = cover && route(cover);
    if (!direction && context.canShoot(position)) {
      return result("holdPosition", undefined, position);
    }
    return result("holdPosition", direction ? move(direction) : wait(), cover);
  }
  if (rules.patrol && !enemy) {
    memory.post ??= { ...position };
    const { post } = memory;
    const { radius } = rules.patrol;
    for (let i = 0; i < CELL_FACES.length; i += 1) {
      const index = ((memory.waypoint ?? 0) + i) % CELL_FACES.length;
      const toward = step(post, CELL_FACES[index]!);
      const goal = {
        x: post.x + (toward.x - post.x) * radius,
        y: post.y + (toward.y - post.y) * radius,
      };
      const direction = canEnter(goal) && route(goal);
      if (direction) {
        memory.waypoint = index;
        return result("patrol", move(direction), goal);
      }
    }
  }
  return { memory };
}

export function isChokepoint(
  grid: GridSize,
  point: Point,
  passable: (point: Point) => boolean,
): boolean {
  const blocked = (direction: Direction) => {
    const neighbor = step(point, direction);
    return !isInBounds(grid, neighbor) || !passable(neighbor);
  };
  return (blocked("north") && blocked("south")) || (blocked("west") && blocked("east"));
}
