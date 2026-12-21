import { chebyshevDistance } from "../core/geometry";
import type { Point } from "../core/geometry";
import { cellIndex, cellPoint, neighbors } from "../core/grid";
import type { Rng } from "../core/rng";
import { doorAt, exitAt, tileAt } from "../rules/terrain";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry, TileTemplate } from "../templates";

const tileNumber = (content: ContentRegistry, id: TileTemplate["id"]) =>
  content.tiles.findIndex((tile) => tile.id === id);

/** Bare floor: nothing lies on it that water or shards would wipe out. */
function bareFloor(
  content: ContentRegistry,
  location: DeepReadonly<LocationState>,
  point: Point,
): boolean {
  return (
    !!tileAt(content, location, point)?.bare && !doorAt(location, point) && !exitAt(location, point)
  );
}

/** Pieces fly from a broken thing onto the floor around it. */
export function scatterPieces(
  content: ContentRegistry,
  location: LocationState,
  position: Point,
  { tile, count }: { readonly tile: TileTemplate["id"]; readonly count: number },
  rng: Rng,
): void {
  const pieces = tileNumber(content, tile);
  const floor = neighbors(location, position).filter((point) =>
    bareFloor(content, location, point),
  );
  for (const point of pieces < 0 ? [] : rng.shuffle(floor).slice(0, count)) {
    location.tiles[cellIndex(point, location.width)] = pieces;
  }
}

export function startLeak(
  content: ContentRegistry,
  location: LocationState,
  position: Point,
  time: number,
): void {
  const leak = tileAt(content, location, position)?.leak;
  if (leak) {
    (location.leaks ??= {})[cellIndex(position, location.width)] = {
      at: time + leak.every,
      left: leak.drips,
    };
  }
}

export function nextDrip({ leaks }: DeepReadonly<LocationState>): number {
  return Math.min(Infinity, ...Object.values(leaks ?? {}).map(({ at }) => at));
}

/** Lets out the water that has run by now. Returns whether the floor has changed. */
export function runLeaks(
  content: ContentRegistry,
  location: LocationState,
  time: number,
  rng: Rng,
): boolean {
  let changed = false;
  for (const [key, flow] of Object.entries(location.leaks ?? {})) {
    const cell = Number(key);
    const position = cellPoint(cell, location.width);
    const leak = tileAt(content, location, position)?.leak;
    while (leak && flow.left > 0 && flow.at <= time) {
      changed = spill(content, location, position, leak, rng) || changed;
      flow.left -= 1;
      flow.at += leak.every;
    }
    if (!leak || flow.left <= 0) {
      const dry = leak ? tileNumber(content, leak.becomes) : -1;
      if (dry >= 0) {
        location.tiles[cell] = dry;
        changed = true;
      }
      delete location.leaks![cell];
    }
  }
  if (location.leaks && !Object.keys(location.leaks).length) {
    delete location.leaks;
  }
  return changed;
}

/** One more splash: it falls on a dry cell, or makes a cell that is wet already wetter. */
function spill(
  content: ContentRegistry,
  location: LocationState,
  source: Point,
  { spills }: NonNullable<TileTemplate["leak"]>,
  rng: Rng,
): boolean {
  const stages = spills.map((id) => tileNumber(content, id));
  const stage = (point: Point) => stages.indexOf(location.tiles[cellIndex(point, location.width)]!);
  const around = neighbors(location, source);
  // Shards do not hold water: it runs past them, one cell further.
  const beyond = around
    .filter((point) => tileAt(content, location, point)?.passable)
    .flatMap((point) => neighbors(location, point))
    .filter((point) => chebyshevDistance(point, source) === 2);
  const bare = (points: readonly Point[]) =>
    points.filter((point) => bareFloor(content, location, point));
  const near = bare(around);
  const dry = near.length ? near : bare(beyond);
  const standing = [...around, ...beyond].filter(
    (point) => stage(point) >= 0 && stage(point) < stages.length - 1,
  );
  const fill = standing.length > 0 && (dry.length === 0 || standing.length > 2 || rng.chance(50));
  const choice = fill ? standing : dry;
  if (!choice.length) {
    return false;
  }
  const point = rng.pick(choice);
  location.tiles[cellIndex(point, location.width)] = stages[stage(point) + 1]!;
  return true;
}
