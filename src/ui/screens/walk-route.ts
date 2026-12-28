import { objectAt } from "../../sim/commands/interact";
import type { Direction, Point } from "../../sim/core/geometry";
import {
  bresenhamLine,
  chebyshevDistance,
  DIRECTIONS,
  distanceSquared,
  step,
} from "../../sim/core/geometry";
import { cellIndex, isInBounds } from "../../sim/core/grid";
import type { Game } from "../../sim/game";
import { explosiveAt } from "../../sim/rules/blast";
import { knowsMine, mineAt } from "../../sim/rules/ordnance";
import { findPath } from "../../sim/rules/pathfinding";
import { doorAt, standsInWay, tileAt } from "../../sim/rules/terrain";
import { powered } from "../../sim/world/facility";
import { localWeather, weatherModifier } from "../../sim/world/weather";
import type { ContentRegistry } from "../../sim/templates";

export function walkObstacle(game: Game, content: ContentRegistry, point: Point): boolean {
  const { core, location } = game.state;
  const mine = location.mines && mineAt(location, point)?.mine;
  // The way goes round a mine that is known: only a deliberate step leads onto it.
  if (game.actorAt(point) !== undefined || (mine && knowsMine(core.playerId, mine))) {
    return true;
  }
  const object = objectAt(game.state.location, point);
  return (
    !!object?.terminal ||
    !!explosiveAt(content, game.state.location.entities, point) ||
    standsInWay(content, object?.object)
  );
}

/** Outweighs any sum of deviations from the line on a map. */
const DIAGONAL_STEP = 2 ** 32;

export interface TravelWay {
  readonly route: readonly Direction[];
  readonly minutes: number;
}

/** What a step through a land nobody has seen yet is taken to cost, in minutes. */
const UNKNOWN_STEP = 40;
/** Minutes come first; among equal ways the one with fewer diagonal steps is taken. */
const MINUTE = 1024;

/**
 * The quickest way over the map of the region: a road is worth a detour, hills are gone around.
 * The search goes towards the goal and ends there, so it does not depend on how many places are known.
 */
export function quickestWay(
  game: Game,
  content: ContentRegistry,
  from: Point,
  to: Point,
  blocked: ReadonlySet<number> = new Set(),
): TravelWay | undefined {
  const { location, core } = game.state;
  if (!isInBounds(location, to) || !isInBounds(location, from)) {
    return;
  }
  const slow = 100 + weatherModifier(content, localWeather(content, core, location), "travelExtra");
  const least = content.tiles.reduce(
    (minutes, tile) => Math.min(minutes, tile.travelMinutes ?? minutes),
    UNKNOWN_STEP,
  );
  const costOf = (point: Point): number | undefined => {
    const cell = cellIndex(point, location.width);
    const seen = game.isVisible(point);
    if (blocked.has(cell) || (seen && walkObstacle(game, content, point))) {
      return;
    }
    if (!seen && !location.explored[cell]) {
      return UNKNOWN_STEP;
    }
    const tile =
      content.tiles[(seen ? location.tiles : (location.rememberedTiles ?? location.tiles))[cell]!];
    return tile?.passable ? (tile.travelMinutes ?? UNKNOWN_STEP) : undefined;
  };
  const ahead = (point: Point) => chebyshevDistance(point, to) * least * MINUTE;
  const start = cellIndex(from, location.width);
  const goal = cellIndex(to, location.width);
  const best = new Map<number, { cost: number; via?: { from: number; direction: Direction } }>([
    [start, { cost: 0 }],
  ]);
  const settled = new Set<number>();
  const queue: Step[] = [{ point: from, order: ahead(from) }];
  for (let next = takeFirst(queue); next; next = takeFirst(queue)) {
    const { point } = next;
    const cell = cellIndex(point, location.width);
    if (settled.has(cell)) {
      continue;
    }
    settled.add(cell);
    if (cell === goal) {
      break;
    }
    for (const direction of DIRECTIONS) {
      const beside = step(point, direction);
      if (!isInBounds(location, beside)) {
        continue;
      }
      const index = cellIndex(beside, location.width);
      const minutes = settled.has(index) ? undefined : costOf(beside);
      if (minutes === undefined) {
        continue;
      }
      const diagonal = beside.x !== point.x && beside.y !== point.y;
      const cost = best.get(cell)!.cost + minutes * MINUTE + Number(diagonal);
      if (cost < (best.get(index)?.cost ?? Infinity)) {
        best.set(index, { cost, via: { from: cell, direction } });
        put(queue, { point: beside, order: cost + ahead(beside) });
      }
    }
  }
  if (!settled.has(goal)) {
    return;
  }
  const route: Direction[] = [];
  for (let via = best.get(goal)?.via; via; via = best.get(via.from)?.via) {
    route.push(via.direction);
  }
  const minutes = Math.floor(best.get(goal)!.cost / MINUTE);
  return { route: route.reverse(), minutes: Math.round((minutes * slow) / 100) };
}

interface Step {
  readonly point: Point;
  readonly order: number;
}

/** The queue is a heap: the nearest step always lies first. */
function put(queue: Step[], added: Step): void {
  let at = queue.length;
  while (at > 0) {
    const parent = (at - 1) >> 1;
    if (queue[parent]!.order <= added.order) {
      break;
    }
    queue[at] = queue[parent]!;
    at = parent;
  }
  queue[at] = added;
}

function takeFirst(queue: Step[]): Step | undefined {
  const first = queue[0];
  const last = queue.pop();
  if (!last || !queue.length) {
    return first;
  }
  let at = 0;
  for (let child = 1; child < queue.length; child = 2 * at + 1) {
    if (child + 1 < queue.length && queue[child + 1]!.order < queue[child]!.order) {
      child += 1;
    }
    if (queue[child]!.order >= last.order) {
      break;
    }
    queue[at] = queue[child]!;
    at = child;
  }
  queue[at] = last;
  return first;
}

/** A way over the cells the hero remembers, however long; only without one, through the unknown. */
export function walkRoute(
  game: Game,
  content: ContentRegistry,
  from: Point,
  to: Point,
  blocked: ReadonlySet<number>,
  origin = from,
): readonly Direction[] | undefined {
  if (game.state.location.id === game.state.core.world?.overworld) {
    return quickestWay(game, content, from, to, blocked)?.route;
  }
  return (
    findRoute(game, content, from, to, blocked, origin, false) ??
    findRoute(game, content, from, to, blocked, origin, true)
  );
}

function findRoute(
  game: Game,
  content: ContentRegistry,
  from: Point,
  to: Point,
  blocked: ReadonlySet<number>,
  origin: Point,
  throughUnknown: boolean,
) {
  const { location, core } = game.state;
  if (!isInBounds(location, to)) {
    return;
  }
  const canEnter = (point: Point) => {
    const cell = cellIndex(point, location.width);
    if (blocked.has(cell)) {
      return false;
    }
    if (game.isVisible(point)) {
      const door = doorAt(location, point);
      return (
        (tileAt(content, location, point)?.passable === true ||
          (!!door && !door.locked && powered(location, door.powered, core.world))) &&
        !walkObstacle(game, content, point)
      );
    }
    if (!location.explored[cell]) {
      return throughUnknown;
    }
    const tile = content.tiles[(location.rememberedTiles ?? location.tiles)[cell]!];
    return tile?.passable === true || tile?.glyph?.fg === "door";
  };
  const dx = to.x - origin.x;
  const dy = to.y - origin.y;
  const deviation = ({ x, y }: Point) => Math.abs(dx * (y - origin.y) - dy * (x - origin.x));
  const line = bresenhamLine(origin, to);
  const indexOnLine = line.findIndex((point) => distanceSquared(point, from) === 0);
  if (indexOnLine >= 0) {
    const remaining = line.slice(indexOnLine + 1);
    if (remaining.every(canEnter)) {
      return remaining.map((point, index) =>
        DIRECTIONS.find(
          (direction) => distanceSquared(step(line[indexOnLine + index]!, direction), point) === 0,
        )!,
      );
    }
  }
  return findPath(
    location,
    from,
    to,
    canEnter,
    location.width * location.height,
    (point, direction) => {
      const offset = step({ x: 0, y: 0 }, direction);
      const diagonal = offset.x !== 0 && offset.y !== 0;
      // Among routes of equal length in turns, the one with fewer diagonal steps is truly shorter:
      // otherwise a side opening lures the hero one step aside and back towards the straight line.
      // Only then the route keeps close to that line.
      return (diagonal ? DIAGONAL_STEP : 0) + deviation(point);
    },
  );
}
