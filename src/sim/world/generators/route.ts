import type { GridSize } from "../../core/grid";
import { cardinalCells } from "./sections";

export const RETURN_VISIT = -2;

export interface DungeonRoute {
  readonly path: readonly number[];
  readonly controls: readonly number[];
  readonly distance: Int32Array;
}

type Requirements = ReadonlyMap<number, readonly number[]>;

interface Visit {
  readonly cell: number;
  readonly cost: number;
  readonly mask: bigint;
  readonly previous?: Visit;
  readonly control?: number;
}

// Walk freely between barriers. Keep a separate inventory of permanent unlocks
// only at the handful of places where it matters, not on every floor tile.
export function measureRoute(
  grid: GridSize,
  walkable: Uint8Array,
  entry: number,
  finish: number | undefined,
  gates: Requirements,
  prerequisites: Requirements,
  exitControls: readonly number[] = [],
): DungeonRoute {
  const bits = new Map<number, bigint>();
  const bit = (cell: number) => {
    if (!bits.has(cell)) {
      bits.set(cell, 1n << BigInt(bits.size));
    }
    return bits.get(cell)!;
  };
  const required = (cells: readonly number[]) => cells.reduce((mask, cell) => mask | bit(cell), 0n);
  const exitMask = required(exitControls);
  const stops = new Uint8Array(walkable.length);
  const targets = [...gates].map(([cell, needs]) => {
    stops[cell] = 1;
    return { cell, needs: required(needs), gain: 0n, control: undefined as number | undefined };
  });
  for (const [control, gain] of bits) {
    if (control < 0) {
      continue;
    }
    const needs = required(prerequisites.get(control) ?? []);
    // A fixed terminal is operated from a free cell beside it.
    const positions = walkable[control] ? [control] : cardinalCells(grid, control);
    for (const cell of positions) {
      if (walkable[cell]) {
        targets.push({ cell, needs: needs | required(gates.get(cell) ?? []), gain, control });
      }
    }
  }

  const queue = new Int32Array(walkable.length);
  function flood(origins: readonly number[]) {
    const distance = new Int32Array(walkable.length).fill(-1);
    const parent = new Int32Array(walkable.length).fill(-1);
    let tail = 0;
    for (const origin of origins) {
      if (walkable[origin] && distance[origin] === -1) {
        distance[origin] = 0;
        queue[tail++] = origin;
      }
    }
    for (let head = 0; head < tail; head += 1) {
      const cell = queue[head]!;
      for (const next of cardinalCells(grid, cell)) {
        if (!walkable[next] || distance[next] !== -1) {
          continue;
        }
        distance[next] = distance[cell]! + 1;
        parent[next] = cell;
        if (!stops[next]) {
          queue[tail++] = next;
        }
      }
    }
    return { distance, parent };
  }
  const fields = new Map<number, ReturnType<typeof flood>>();
  function field(cell: number) {
    let result = fields.get(cell);
    if (!result) {
      result = flood([cell]);
      fields.set(cell, result);
    }
    return result;
  }
  function search(origins: readonly number[], initial: bigint, goal?: number) {
    let goalCost = Infinity;
    let goalVisit: Visit | undefined;
    const start: Visit = { cell: -1, mask: initial, cost: 0 };
    fields.set(start.cell, flood(origins));
    const pending = [start];
    const best = new Map<bigint, Map<number, Visit>>();
    const arrivals = new Map<number, Visit>([[start.cell, start]]);
    for (const visit of pending) {
      if (visit !== start && best.get(visit.mask)?.get(visit.cell) !== visit) {
        continue;
      }
      const { distance } = field(visit.cell);
      if (
        goal !== undefined &&
        distance[goal]! >= 0 &&
        (!stops[goal] || goal === visit.cell) &&
        (visit.mask & exitMask) === exitMask &&
        visit.cost + distance[goal]! < goalCost
      ) {
        goalCost = visit.cost + distance[goal]!;
        goalVisit = visit;
      }
      for (const target of targets) {
        const { cell, needs, gain, control } = target;
        const steps = distance[cell]!;
        if (steps < 0 || (visit.mask & needs) !== needs || (visit.mask & gain) !== 0n) {
          continue;
        }
        const mask = visit.mask | gain;
        const cost = visit.cost + steps + Number(control !== undefined);
        if (cost >= goalCost) {
          continue;
        }
        let reached = best.get(mask);
        if (!reached) {
          reached = new Map();
          best.set(mask, reached);
        }
        if ((reached.get(cell)?.cost ?? Infinity) <= cost) {
          continue;
        }
        const next = { cell, cost, mask, previous: visit, control };
        reached.set(cell, next);
        pending.push(next);
        if (stops[cell] && (arrivals.get(cell)?.cost ?? Infinity) > cost) {
          arrivals.set(cell, next);
        }
      }
    }
    return { goalVisit, arrivals };
  }

  function spread({ arrivals }: ReturnType<typeof search>) {
    // Beyond the last door no further interactions are necessary.
    const distance = new Int32Array(walkable.length).fill(-1);
    const via: Visit[] = [];
    for (const visit of arrivals.values()) {
      const local = field(visit.cell).distance;
      for (let cell = 0; cell < local.length; cell += 1) {
        if (local[cell]! < 0 || (stops[cell] && cell !== visit.cell && local[cell] !== 0)) {
          continue;
        }
        const cost = visit.cost + local[cell]!;
        if (distance[cell] === -1 || cost < distance[cell]!) {
          distance[cell] = cost;
          via[cell] = visit;
        }
      }
    }
    return { distance, via };
  }

  const fromEntry = search([entry], 0n, finish);
  let end = finish ?? entry;
  let last = fromEntry.goalVisit;
  if (finish === undefined) {
    const { distance, via } = spread(fromEntry);
    distance.forEach((cost, cell) => {
      if (cost > distance[end]!) {
        end = cell;
      }
    });
    last = via[end];
  }
  if (!last) {
    return { path: [], controls: [], distance: new Int32Array(walkable.length).fill(-1) };
  }
  const path: number[] = [];
  const controls: number[] = [];
  let cell = end;
  for (let visit: Visit | undefined = last; visit; visit = visit.previous) {
    const { parent } = field(visit.cell);
    while (parent[cell] !== -1) {
      path.push(cell);
      cell = parent[cell]!;
    }
    if (visit.control !== undefined) {
      controls.push(visit.control);
    }
  }
  path.push(entry);
  path.reverse();
  controls.reverse();
  const { distance } = spread(search(path, last.mask));
  const remote = bits.get(RETURN_VISIT);
  if (remote) {
    const later = spread(search(path, last.mask | remote)).distance;
    later.forEach((steps, i) => {
      if (distance[i] === -1 && steps >= 0) {
        distance[i] = RETURN_VISIT;
      }
    });
  }
  for (const control of controls) {
    distance[control] = 0;
  }
  return { path, controls, distance };
}
