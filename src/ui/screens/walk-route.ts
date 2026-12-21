import { objectAt } from "../../sim/commands/interact";
import type { Point } from "../../sim/core/geometry";
import { bresenhamLine, DIRECTIONS, distanceSquared, step } from "../../sim/core/geometry";
import { cellIndex, isInBounds } from "../../sim/core/grid";
import type { Game } from "../../sim/game";
import { explosiveAt } from "../../sim/rules/blast";
import { findPath } from "../../sim/rules/pathfinding";
import { doorAt, standsInWay, tileAt } from "../../sim/rules/terrain";
import { powered } from "../../sim/world/facility";
import type { ContentRegistry } from "../../sim/templates";

export function walkObstacle(game: Game, content: ContentRegistry, point: Point): boolean {
  if (game.actorAt(point) !== undefined) {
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

/** A way over the cells the hero remembers, however long; only without one, through the unknown. */
export function walkRoute(
  game: Game,
  content: ContentRegistry,
  from: Point,
  to: Point,
  blocked: ReadonlySet<number>,
  origin = from,
) {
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
