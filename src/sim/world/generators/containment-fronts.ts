import { chebyshevDistance } from "../../core/geometry";
import { cellPoint } from "../../core/grid";
import type { GridSize } from "../../core/grid";
import type { Rng } from "../../core/rng";
import type { FacilityMap, FacilityRoom } from "../facility";
import type { Door } from "../world";
import { UNREACHABLE } from "./containment-flow";
import type { containmentFlow } from "./containment-flow";
import { cardinalCells } from "./sections";

interface FrontSite {
  readonly room: FacilityRoom;
  readonly door: number;
  readonly outside: number;
}

export interface ContainmentFront extends FrontSite {
  readonly distance: Uint16Array;
}

export function containmentFronts(
  grid: GridSize,
  map: FacilityMap,
  doors: Readonly<Record<number, Door>>,
  open: Uint8Array,
  fromEntry: Uint16Array,
  clear: (cell: number) => boolean,
  roles: readonly string[],
  flow: ReturnType<typeof containmentFlow>,
  rng: Rng,
): ContainmentFront[] {
  const candidates = rng.shuffle(
    map.rooms.flatMap((room): FrontSite[] => {
      if (room.doors.length !== 1 || room.cells.filter(clear).length < 2) {
        return [];
      }
      const door = room.doors[0]!;
      if (!doors[door] || doors[door].open || fromEntry[door] === UNREACHABLE) {
        return [];
      }
      const outside = cardinalCells(grid, door).find(
        (cell) =>
          map.byCell[cell] !== room.id + 1 &&
          open[cell] &&
          fromEntry[cell]! >= 8 &&
          fromEntry[cell] !== UNREACHABLE,
      );
      return outside === undefined ? [] : [{ room, door, outside }];
    }),
  );
  if (!candidates.length) {
    return [];
  }
  const point = (cell: number) => cellPoint(cell, grid.width);
  const build = (site: FrontSite): ContainmentFront => {
    const distance = new Uint16Array(open.length);
    flow([site.outside], open, distance);
    return { ...site, distance };
  };
  const preferred = roles
    .map((role) => candidates.find(({ room }) => room.role === role))
    .find((site) => site !== undefined);
  const fronts = [build(preferred ?? candidates[0]!)];
  while (fronts.length < 3) {
    let best: FrontSite | undefined;
    let score = 0;
    for (const site of candidates) {
      const separation = Math.min(...fronts.map(({ distance }) => distance[site.outside]!));
      const direct = Math.min(
        ...fronts.map(({ outside }) => chebyshevDistance(point(outside), point(site.outside))),
      );
      if (separation < 24 || direct < 14) {
        continue;
      }
      const role = roles.indexOf(site.room.role);
      const value = separation + direct / 2 + (role < 0 ? 0 : 16 - role * 4);
      if (value > score) {
        best = site;
        score = value;
      }
    }
    if (!best) {
      break;
    }
    fronts.push(build(best));
  }
  return fronts;
}
