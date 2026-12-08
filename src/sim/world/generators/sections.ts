import type { Point } from "../../core/geometry";
import type { GridSize } from "../../core/grid";
import { cellIndex, cellPoint, isInBounds } from "../../core/grid";

interface Opening {
  readonly a: number;
  readonly b: number;
  readonly position: Point;
  readonly door: boolean;
}

interface Section {
  readonly id: number;
  readonly kind: "room" | "corridor" | "junction";
  readonly role?: string;
  readonly cells: readonly Point[];
  readonly area: number;
  readonly exits: number;
  readonly distance: number;
  readonly deadEnd: boolean;
  readonly required: boolean;
}

export interface SectionGraph {
  readonly byCell: Int32Array;
  readonly sections: readonly Section[];
  readonly openings: readonly Opening[];
}

export function cardinalCells(grid: GridSize, index: number): number[] {
  const { width, height } = grid;
  if (index < 0 || index >= width * height) {
    return [];
  }
  const x = index % width;
  const result: number[] = [];
  if (index >= width) {
    result.push(index - width);
  }
  if (x < width - 1) {
    result.push(index + 1);
  }
  if (index < width * (height - 1)) {
    result.push(index + width);
  }
  if (x > 0) {
    result.push(index - 1);
  }
  return result;
}

export function reachableCells(
  grid: GridSize,
  from: Point,
  open: (index: number) => boolean,
): Set<number> {
  const first = cellIndex(from, grid.width);
  const visited = new Set<number>();
  if (isInBounds(grid, from) && open(first)) {
    visited.add(first);
    for (const index of visited) {
      for (const neighbor of cardinalCells(grid, index)) {
        if (open(neighbor)) {
          visited.add(neighbor);
        }
      }
    }
  }
  return visited;
}

export function sectionGraph(
  grid: GridSize,
  open: (cell: number) => boolean,
  doors: ReadonlySet<number>,
  rooms: Int32Array,
  roles: readonly (string | undefined)[],
  entry: Point,
  descent?: Point,
): SectionGraph {
  const byCell = new Int32Array(grid.width * grid.height).fill(-1);
  const walkable = Uint8Array.from(byCell, (_, index) => Number(open(index)));
  const adjacent: (number[] | undefined)[] = new Array(byCell.length);
  for (let index = 0; index < walkable.length; index += 1) {
    if (walkable[index]) {
      adjacent[index] = cardinalCells(grid, index).filter((next) => walkable[next]);
    }
  }
  const subdivision = (index: number): number => {
    if (rooms[index]! >= 0) {
      return rooms[index]!;
    }
    if (adjacent[index]!.length > 2) {
      return -2;
    }
    return -1;
  };
  const groups: { id: number; cells: number[]; label: number }[] = [];
  for (let cell = 0; cell < byCell.length; cell += 1) {
    if (!walkable[cell] || doors.has(cell) || byCell[cell]! >= 0) {
      continue;
    }
    const id = groups.length;
    const label = subdivision(cell);
    const cells = [cell];
    byCell[cell] = id;
    for (const index of cells) {
      for (const next of adjacent[index]!) {
        if (byCell[next]! < 0 && !doors.has(next) && subdivision(next) === label) {
          byCell[next] = id;
          cells.push(next);
        }
      }
    }
    groups.push({ id, cells, label });
  }
  const openings: Opening[] = [];
  const paths = groups.map(() => new Set<number>());
  const exitCounts = new Uint16Array(groups.length);
  const added = new Set<string>();
  function connect(a: number, b: number, cell: number, door: boolean): void {
    if (a === b || a < 0 || b < 0) {
      return;
    }
    const ends = [Math.min(a, b), Math.max(a, b)] as const;
    const key = door ? `${ends.join("/")}/${cell}` : ends.join("/");
    if (!added.has(key)) {
      added.add(key);
      paths[a]!.add(b);
      paths[b]!.add(a);
      exitCounts[a]! += 1;
      exitCounts[b]! += 1;
      openings.push({ a: ends[0], b: ends[1], position: cellPoint(cell, grid.width), door });
    }
  }
  for (const cell of doors) {
    const around = [
      ...new Set(adjacent[cell]!.map((next) => byCell[next]!).filter((id) => id >= 0)),
    ];
    const first = around[0];
    if (first !== undefined) {
      byCell[cell] = first;
      groups[first]!.cells.push(cell);
      for (const another of around.slice(1)) {
        connect(first, another, cell, true);
      }
    }
  }
  for (let cell = 0; cell < byCell.length; cell += 1) {
    if (byCell[cell]! < 0 || doors.has(cell)) {
      continue;
    }
    for (const next of adjacent[cell]!) {
      if (!doors.has(next)) {
        connect(byCell[cell]!, byCell[next]!, next, false);
      }
    }
  }

  const start = byCell[cellIndex(entry, grid.width)]!;
  const down = descent ? byCell[cellIndex(descent, grid.width)]! : -1;
  function distances(blocked = -1) {
    const result = new Int32Array(groups.length).fill(-1);
    if (start < 0 || start === blocked) {
      return result;
    }
    const queue = [start];
    result[start] = 0;
    for (const from of queue) {
      for (const next of paths[from]!) {
        if (next !== blocked && result[next]! < 0) {
          result[next] = result[from]! + 1;
          queue.push(next);
        }
      }
    }
    return result;
  }
  const fromEntry = distances();
  // A section can be compulsory only if it lies on a shortest route to the descent.
  const route = new Set<number>();
  if (down >= 0 && fromEntry[down]! >= 0) {
    let section = down;
    route.add(section);
    while (section !== start) {
      const next = [...paths[section]!].find((id) => fromEntry[id] === fromEntry[section]! - 1)!;
      route.add(next);
      section = next;
    }
  }
  return {
    byCell,
    openings,
    sections: groups.map(({ id, cells, label }) => ({
      id,
      kind: label >= 0 ? "room" : label === -2 ? "junction" : "corridor",
      role: roles[label],
      cells: cells.map((cell) => cellPoint(cell, grid.width)),
      area: cells.length,
      exits: exitCounts[id]!,
      distance: fromEntry[id]!,
      deadEnd: exitCounts[id] === 1,
      required: route.has(id) && (id === down || distances(id)[down]! < 0),
    })),
  };
}
