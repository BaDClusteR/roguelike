import type { Point } from "../../core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../../core/grid";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import type { LocationState } from "../../state/state";
import type { ContentRegistry } from "../../templates";
import type { FacilityRoom, Fitting } from "../facility";
import { cardinalCells } from "./sections";

interface Dot {
  readonly along: number;
  readonly inward: number;
  readonly letter: string;
}

/** One of the eight ways to turn a plan: which way its rows run and which way they follow. */
interface Turn {
  readonly along: Point;
  readonly inward: Point;
}

type Furnished = Pick<
  LocationState,
  "width" | "height" | "tiles" | "entities" | "doors" | "facility" | "power" | "blood" | "soot"
> & {
  readonly exits?: Readonly<Record<number, unknown>>;
  readonly corpses?: Readonly<Record<number, { readonly position: Point }>>;
};

const RING = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
] as const;

const TURNS: readonly Turn[] = [
  { along: { x: 1, y: 0 }, inward: { x: 0, y: 1 } },
  { along: { x: -1, y: 0 }, inward: { x: 0, y: 1 } },
  { along: { x: 1, y: 0 }, inward: { x: 0, y: -1 } },
  { along: { x: -1, y: 0 }, inward: { x: 0, y: -1 } },
  { along: { x: 0, y: 1 }, inward: { x: 1, y: 0 } },
  { along: { x: 0, y: -1 }, inward: { x: 1, y: 0 } },
  { along: { x: 0, y: 1 }, inward: { x: -1, y: 0 } },
  { along: { x: 0, y: -1 }, inward: { x: -1, y: 0 } },
];

/** A room never gets more obstacles than this share of its floor. */
const CROWDED = 0.45;

/**
 * Brings in the things that only make a room look like itself: shelves, curtains, cables, rags.
 *
 * It is the last step, when people, notes and traces already have their places, so it takes
 * only the floor nobody needs. An obstacle appears where the cells around it stay connected:
 * a place that could be reached before can be reached afterwards.
 */
export function fitRooms(
  content: ContentRegistry,
  location: Furnished,
  floor: number,
  seed: string,
): void {
  const { facility, tiles, width } = location;
  const legend = content.fittings;
  if (!facility || !legend) {
    return;
  }
  const numbers = new Map(content.tiles.map(({ id }, index) => [id, index]));
  const tileOf = (letter: string) => {
    const id = Object.hasOwn(legend, letter) ? legend[letter] : undefined;
    return id === undefined ? undefined : numbers.get(id);
  };
  const doors = new Set(Object.keys(location.doors ?? {}).map(Number));
  const exits = Object.keys(location.exits ?? {}).map(Number);
  const taken = new Set([
    ...doors,
    ...exits,
    ...Object.keys(location.blood ?? {}).map(Number),
    ...Object.keys(location.soot ?? {}).map(Number),
    ...Object.values(location.corpses ?? {}).map(({ position }) => cellIndex(position, width)),
  ]);
  /** Cells one has to come up to keep their neighbors free. */
  const clear = new Set([...doors, ...exits].flatMap((cell) => cardinalCells(location, cell)));
  const fixtures = new Set<number>();
  for (const { position, actor, item } of Object.values(location.entities)) {
    if (position) {
      const cell = cellIndex(position, width);
      taken.add(cell);
      if (!actor && !item) {
        fixtures.add(cell);
        cardinalCells(location, cell).forEach((next) => clear.add(next));
      }
    }
  }
  const passable = (cell: number) => content.tiles[tiles[cell]!]?.passable === true;
  const walkable = (cell: number) => !fixtures.has(cell) && (doors.has(cell) || passable(cell));
  const free = (cell: number) => tiles[cell] === floor && !taken.has(cell);

  function staysConnected(cell: number): boolean {
    const { x, y } = cellPoint(cell, width);
    const ring = RING.map(([dx, dy]) => {
      const point = { x: x + dx, y: y + dy };
      return isInBounds(location, point) && walkable(cellIndex(point, width));
    });
    const gap = ring.indexOf(false);
    if (gap < 0) {
      return true;
    }
    let groups = 0;
    let straight = false;
    for (let step = 1; step <= ring.length; step += 1) {
      const index = (gap + step) % ring.length;
      if (ring[index]) {
        straight ||= index % 2 === 0;
      } else {
        groups += Number(straight);
        straight = false;
      }
    }
    return groups === 1;
  }

  for (const room of facility.rooms) {
    const role = content.roomRoles?.[room.role];
    if (role?.fittings?.length) {
      const indoors = !!role.requires?.room && !room.relaxed?.includes("room");
      furnish(
        room,
        role.fittings,
        indoors,
        new Rng(createRngState(deriveSeed(seed, "fittings", String(room.id)))),
      );
    }
  }

  function furnish(
    room: FacilityRoom,
    fittings: readonly Fitting[],
    indoors: boolean,
    rng: Rng,
  ): void {
    const inside = new Set(room.cells.filter((cell) => !doors.has(cell)));
    const cells = [...inside];
    if (!cells.length) {
      return;
    }
    const points = cells.map((cell) => cellPoint(cell, width));
    const left = Math.min(...points.map(({ x }) => x));
    const right = Math.max(...points.map(({ x }) => x));
    const top = Math.min(...points.map(({ y }) => y));
    const bottom = Math.max(...points.map(({ y }) => y));
    const lying = right - left >= bottom - top;
    const [from, to, first, last] = lying ? [left, right, top, bottom] : [top, bottom, left, right];
    const across = (along: number, side: number) =>
      lying ? side * width + along : along * width + side;
    let obstacles = cells.filter((cell) => !walkable(cell)).length;

    function put(cell: number, letter: string): boolean {
      const tile = tileOf(letter);
      const template = tile === undefined ? undefined : content.tiles[tile];
      if (tile === undefined || !template || !inside.has(cell) || !free(cell)) {
        return false;
      }
      if (!template.passable) {
        if (
          !indoors ||
          clear.has(cell) ||
          obstacles + 1 > cells.length * CROWDED ||
          !staysConnected(cell)
        ) {
          return false;
        }
        obstacles += 1;
      }
      tiles[cell] = tile;
      if (template.light && Object.hasOwn(location.power ?? {}, room.zone)) {
        facility!.lamps[cell] = { circuit: room.zone };
      }
      return true;
    }

    const shifted = (origin: number, { along, inward }: Turn, a: number, b: number) => {
      const { x, y } = cellPoint(origin, width);
      const point = { x: x + along.x * a + inward.x * b, y: y + along.y * a + inward.y * b };
      return isInBounds(location, point) ? cellIndex(point, width) : -1;
    };
    const solid = (cell: number) =>
      cell >= 0 && !inside.has(cell) && !doors.has(cell) && !passable(cell);

    function dots(plan: readonly string[]): Dot[] {
      return plan.flatMap((row, inward) =>
        [...row].map((letter, along) => ({ letter, along, inward })),
      );
    }

    /** Along a wall: as much of the plan as the straight part of the wall can take. */
    function byWall({ plan, at }: Fitting): boolean {
      const length = Math.max(...plan.map((row) => row.length));
      let best = 0;
      let options: { origin: number; turn: Turn }[] = [];
      for (const origin of cells) {
        for (const turn of TURNS) {
          if (at === "corner" && !solid(shifted(origin, turn, -1, 0))) {
            continue;
          }
          let run = 0;
          while (
            run < length &&
            free(shifted(origin, turn, run, 0)) &&
            inside.has(shifted(origin, turn, run, 0)) &&
            solid(shifted(origin, turn, run, -1))
          ) {
            run += 1;
          }
          if (run > best) {
            best = run;
            options = [];
          }
          if (run && run === best) {
            options.push({ origin, turn });
          }
        }
      }
      if (best < Math.min(2, length)) {
        return false;
      }
      const { origin, turn } = rng.pick(options);
      return dots(plan)
        .filter(({ along }) => along < best)
        .map(({ along, inward, letter }) => put(shifted(origin, turn, along, inward), letter))
        .some(Boolean);
    }

    /** Away from the walls, with room to walk around. */
    function inTheMiddle({ plan }: Fitting): boolean {
      const parts = dots(plan);
      const middle = { x: (left + right) / 2, y: (top + bottom) / 2 };
      const spots = rng.shuffle(cells).flatMap((origin) =>
        rng.shuffle(TURNS).flatMap((turn) => {
          const own = new Map(
            parts.map(({ along, inward, letter }) => [
              shifted(origin, turn, along, inward),
              letter,
            ]),
          );
          const fits = [...own].every(
            ([cell, letter]) =>
              inside.has(cell) &&
              (letter === "." ? walkable(cell) : free(cell) && !clear.has(cell)) &&
              cardinalCells(location, cell).every((next) => own.has(next) || walkable(next)),
          );
          const { x, y } = cellPoint(origin, width);
          return fits
            ? [{ own, distance: (x - middle.x) * (x - middle.x) + (y - middle.y) * (y - middle.y) }]
            : [];
        }),
      );
      const spot = spots.sort((a, b) => a.distance - b.distance)[0];
      return !!spot && [...spot.own].map(([cell, letter]) => put(cell, letter)).some(Boolean);
    }

    /** Rows over the whole room with the passages of the plan between them. */
    function inRows({ plan }: Fitting): boolean {
      if (last - first < 4 || to - from < 4) {
        return false;
      }
      const shift = rng.int(0, 2);
      let placed = false;
      for (let side = first + 1; side < last; side += 1) {
        const row = plan[(side - first - 1) % plan.length]!;
        for (let along = from + 1; along < to; along += 1) {
          placed = put(across(along, side), row[(along - from + shift) % row.length]!) || placed;
        }
      }
      return placed;
    }

    /** From wall to wall, with an opening somewhere. */
    function partition({ plan }: Fitting): boolean {
      if (to - from < 8 || last - first < 3) {
        return false;
      }
      const row = plan[0]!;
      const near = Math.floor((to - from) / 3);
      const line = rng.chance(50) ? from + near : to - near;
      const opening = rng.int(first, last);
      const sides = Array.from({ length: last - first + 1 }, (_, index) => first + index);
      let placed = false;
      for (const side of sides.sort((a, b) => Math.abs(b - opening) - Math.abs(a - opening))) {
        if (side !== opening && side !== opening + 1) {
          placed = put(across(line, side), row[(side - first) % row.length]!) || placed;
        }
      }
      return placed;
    }

    /** A way over the floor: from one thing to another, or between two far corners. */
    function trail({ plan, between, over }: Fitting): boolean {
      const tile = tileOf(plan[0]!);
      if (tile === undefined) {
        return false;
      }
      const ground = over === undefined ? floor : numbers.get(over);
      const ends = between && new Set([...between].map(tileOf));
      const starts = ends
        ? cells.filter(
            (cell) =>
              free(cell) && cardinalCells(location, cell).some((next) => ends.has(tiles[next]!)),
          )
        : cells.filter((cell) => walkable(cell));
      if (starts.length < 2) {
        return false;
      }
      const start = rng.pick(starts);
      const { x, y } = cellPoint(start, width);
      const gap = (cell: number) => {
        const point = cellPoint(cell, width);
        return Math.abs(point.x - x) + Math.abs(point.y - y);
      };
      const goal = starts.reduce((far, cell) => (gap(cell) > gap(far) ? cell : far), start);
      const previous = new Map([[start, start]]);
      for (const cell of previous.keys()) {
        for (const next of cardinalCells(location, cell)) {
          if (inside.has(next) && walkable(next) && !previous.has(next)) {
            previous.set(next, cell);
          }
        }
      }
      let placed = false;
      for (let cell = goal; previous.has(cell); cell = previous.get(cell)!) {
        if (tiles[cell] === ground && !taken.has(cell)) {
          tiles[cell] = tile;
          placed = true;
        }
        if (cell === start) {
          break;
        }
      }
      return placed;
    }

    function scatter({ plan }: Fitting): boolean {
      const spots = cells.filter((cell) => free(cell) && !clear.has(cell));
      return spots.length > 0 && put(rng.pick(spots), rng.pick([...plan[0]!]));
    }

    const ways: Record<Fitting["at"], (fitting: Fitting) => boolean> = {
      wall: byWall,
      corner: byWall,
      middle: inTheMiddle,
      rows: inRows,
      across: partition,
      trail,
      floor: scatter,
    };
    for (const fitting of fittings) {
      if (fitting.chance !== undefined && !rng.chance(fitting.chance)) {
        continue;
      }
      const limit = fitting.count ?? 1;
      const count = fitting.perArea
        ? Math.min(limit, Math.floor(cells.length / fitting.perArea))
        : limit;
      for (let index = 0; index < count; index += 1) {
        if (!ways[fitting.at](fitting)) {
          break;
        }
      }
    }
  }
}
