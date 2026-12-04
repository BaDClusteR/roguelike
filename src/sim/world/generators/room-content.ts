import type { TraceTarget } from "../traces";
import { distanceSquared } from "../../core/geometry";
import type { Point } from "../../core/geometry";
import { cellIndex, cellPoint } from "../../core/grid";
import type { GridSize } from "../../core/grid";
import { createRngState, Rng } from "../../core/rng";
import type { LocationState } from "../../state/state";
import type { ContentRegistry } from "../../templates";
import { MAIN_CIRCUIT } from "../facility";
import type {
  FacilityMap,
  FacilityPlan,
  FacilityRoom,
  FacilityTemplate,
  FacilityZone,
  RoomRole,
} from "../facility";
import type { Door, LocationDefinition } from "../world";
import { cardinalCells, reachableCells } from "./sections";
import type { SectionGraph } from "./sections";

export interface FacilityGeneration {
  readonly template: FacilityTemplate;
  readonly plan: FacilityPlan;
  readonly content: ContentRegistry;
  readonly planning?: true;
}
type Section = SectionGraph["sections"][number];
type Spawn = (
  cell: number,
  entity: Omit<LocationState["entities"][number], "id" | "position">,
) => void;

export function assignZones(
  graph: SectionGraph,
  root: number,
  zones: readonly FacilityZone[],
): number[] {
  if (zones.length === 1) {
    return graph.sections.map(() => 0);
  }
  const links = graph.sections.map((): number[] => []);
  for (const { a, b } of graph.openings) {
    links[a]!.push(b);
    links[b]!.push(a);
  }
  const previous = new Map([[root, -1]]);
  for (const [id] of previous) {
    for (const next of links[id]!) {
      if (!previous.has(next)) {
        previous.set(next, id);
      }
    }
  }
  const farthest = [...previous.keys()].at(-1)!;
  const spine: number[] = [];
  for (let id = farthest; id >= 0; id = previous.get(id)!) {
    spine.push(id);
  }
  spine.reverse();
  const total = zones.reduce((sum, zone) => sum + zone.area, 0);
  const assigned = Array<number>(graph.sections.length).fill(-1);
  const area = graph.sections.reduce((sum, section) => sum + section.area, 0);
  let consumed = 0;
  const fronts = zones.map((profile, zone) => {
    const desired = Math.floor((consumed * spine.length) / total);
    consumed += profile.area;
    const seed =
      spine.slice(desired).find((id) => assigned[id] === -1) ??
      [...previous.keys()].find((id) => assigned[id] === -1);
    const owned = new Set<number>();
    const cells = new Set<number>();
    function claim(id: number): void {
      owned.add(id);
      assigned[id] = zone;
    }
    if (seed !== undefined) {
      claim(seed);
      // Reserve nearby rooms for required roles before another zone can claim their approach.
      const requiredRooms = profile.mandatory?.length ? profile.mandatory.length + 1 : 0;
      for (
        let number = Number(graph.sections[seed]!.kind === "room");
        number < requiredRooms;
        number += 1
      ) {
        const route = new Map([...owned].map((id) => [id, -1]));
        let room: number | undefined;
        for (const [id] of route) {
          if (assigned[id] === -1 && graph.sections[id]!.kind === "room") {
            room = id;
            break;
          }
          for (const next of links[id]!) {
            if (assigned[next] === -1 && !route.has(next)) {
              route.set(next, id);
            }
          }
        }
        if (room === undefined) {
          break;
        }
        for (let id = room; id >= 0 && !owned.has(id); id = route.get(id)!) {
          claim(id);
        }
      }
      for (const id of owned) {
        links[id]!.forEach((next) => cells.add(next));
      }
    }
    const filled = [...owned].reduce((sum, id) => sum + graph.sections[id]!.area, 0);
    return { id: zone, cells, filled, target: (area * profile.area) / total };
  });
  while (true) {
    const active = fronts
      .filter(({ cells }) => {
        for (const id of cells) {
          if (assigned[id] !== -1) {
            cells.delete(id);
          }
        }
        return cells.size > 0;
      })
      .sort((a, b) => a.filled / a.target - b.filled / b.target);
    const zone = active[0];
    if (!zone) {
      break;
    }
    const id = [...zone.cells].sort(
      (a, b) => graph.sections[a]!.distance - graph.sections[b]!.distance,
    )[0]!;
    assigned[id] = zone.id;
    zone.cells.delete(id);
    zone.filled += graph.sections[id]!.area;
    links[id]!.filter((next) => assigned[next] === -1).forEach((next) => zone.cells.add(next));
  }
  return assigned.map((id) => Math.max(id, 0));
}

function requirements(section: Section, requires: RoomRole["requires"] = {}) {
  const { minArea, maxArea, minExits, maxExits, deadEnd, required, room } = requires;
  return {
    minArea: minArea === undefined || section.area >= minArea,
    maxArea: maxArea === undefined || section.area <= maxArea,
    minExits: minExits === undefined || section.exits >= minExits,
    maxExits: maxExits === undefined || section.exits <= maxExits,
    deadEnd: !deadEnd || section.deadEnd,
    required: !required || section.required,
    room: !room || section.kind === "room",
  };
}

function placeRoles(
  graph: SectionGraph,
  zoneIds: readonly number[],
  zones: readonly FacilityZone[],
  roles: Readonly<Record<string, RoomRole>>,
  fallback: string,
  gates: ReadonlySet<number>,
  grid: GridSize,
  rng: Rng,
  controlRoles: ReadonlySet<string>,
  access: ReadonlySet<number>,
  scenes: readonly { readonly id: string; readonly target: TraceTarget }[],
  sceneRooms: { id: string; room: number }[],
): FacilityRoom[] {
  const assignments: FacilityRoom[] = [];
  const doors = graph.sections.map((): number[] => []);
  const adjacent = graph.sections.map((): number[] => []);
  for (const { position, door, a, b } of graph.openings) {
    adjacent[a]!.push(b);
    adjacent[b]!.push(a);
    if (door) {
      const cell = cellIndex(position, grid.width);
      doors[a]!.push(cell);
      doors[b]!.push(cell);
    }
  }
  function score(section: Section, role: RoomRole) {
    const p = role.prefers;
    return (
      (p?.deep ?? 0) * section.distance -
      (p?.nearEntry ?? 0) * section.distance +
      (doors[section.id]!.some((cell) => gates.has(cell)) ? (p?.gate ?? 0) : 0) +
      (p?.nearRole && adjacent[section.id]!.some((id) => assignments[id]?.role === p.nearRole)
        ? 12
        : 0) +
      (p?.template && section.role === p.template ? 8 : 0)
    );
  }
  function assign(section: Section, zone: FacilityZone, role: string, relaxed: string[] = []) {
    const profile = roles[role]!;
    const remarks = profile.remarks;
    assignments[section.id] = {
      id: section.id,
      zone: zone.id,
      role,
      cells: section.cells.map((point) => cellIndex(point, grid.width)),
      doors: doors[section.id]!,
      score: score(section, profile),
      ...(relaxed.length ? { relaxed } : {}),
      ...(remarks?.keys.length && rng.chance(remarks.chance)
        ? { remark: rng.pick(remarks.keys) }
        : {}),
    };
  }
  for (const { id, target } of scenes) {
    const section = graph.sections
      .filter((section) => {
        const zone = zones[zoneIds[section.id]!]!;
        return (
          !assignments[section.id] &&
          section.kind === "room" &&
          section.area >= (target.minArea ?? 8) &&
          (!target.zone || target.zone === zone.id) &&
          (!target.role ||
            zone.mandatory?.includes(target.role) ||
            zone.roles.some(({ id }) => id === target.role)) &&
          section.cells.some((point) => access.has(cellIndex(point, grid.width)))
        );
      })
      .sort((a, b) => b.area - a.area || a.distance - b.distance)[0];
    if (section) {
      sceneRooms.push({ id, room: section.id });
      if (target.role) {
        assign(section, zones[zoneIds[section.id]!]!, target.role);
      } else {
        // Reserve the room while allowing the normal zone rules to choose its role.
        assign(section, zones[zoneIds[section.id]!]!, fallback);
      }
    }
  }
  for (const [id, zone] of zones.entries()) {
    const sections = graph.sections.filter((section) => zoneIds[section.id] === id);
    const counts = new Map<string, number>();
    for (const { id } of sections) {
      const assigned = assignments[id]?.role;
      if (assigned) {
        counts.set(assigned, (counts.get(assigned) ?? 0) + 1);
      }
    }
    const give = (section: Section, role: string, relaxed?: string[]) => {
      assign(section, zone, role, relaxed);
      counts.set(role, (counts.get(role) ?? 0) + 1);
    };
    const mandatory = [...(zone.mandatory ?? [])].sort(
      (a, b) =>
        Object.keys(roles[b]!.requires ?? {}).length - Object.keys(roles[a]!.requires ?? {}).length,
    );
    for (const role of mandatory) {
      if (counts.has(role)) {
        continue;
      }
      const profile = roles[role]!;
      const unassigned = sections.filter(({ id }) => !assignments[id]);
      const accessible = controlRoles.has(role)
        ? unassigned.filter(({ cells }) =>
            cells.some((point) => access.has(cellIndex(point, grid.width))),
          )
        : [];
      const candidates = accessible.length ? accessible : unassigned;
      if (!candidates.length) {
        break;
      }
      const relaxed: (keyof NonNullable<RoomRole["requires"]>)[] = [];
      const fits = (section: Section) =>
        Object.entries(requirements(section, profile.requires)).every(
          ([key, ok]) => ok || relaxed.some((value) => value === key),
        );
      for (const key of profile.relax ?? []) {
        if (candidates.some(fits)) {
          break;
        }
        relaxed.push(key);
      }
      const chosen =
        candidates
          .filter(fits)
          .sort((a, b) => score(b, profile) - score(a, profile) || b.area - a.area)[0] ??
        candidates[0]!;
      give(
        chosen,
        role,
        Object.entries(requirements(chosen, profile.requires))
          .filter(([, ok]) => !ok)
          .map(([key]) => key),
      );
    }
    const roomCount = sections.filter(({ kind }) => kind === "room").length;
    for (const section of sections) {
      if (assignments[section.id]) {
        continue;
      }
      const options = zone.roles.flatMap(({ id, weight, max = Infinity, share }) => {
        const limit = Math.min(
          max,
          share === undefined ? Infinity : Math.max(1, Math.round(share * roomCount)),
        );
        const profile = roles[id]!;
        return (counts.get(id) ?? 0) < limit &&
          Object.values(requirements(section, profile.requires)).every(Boolean)
          ? [{ value: id, weight: Math.max(1, weight + score(section, profile)) }]
          : [];
      });
      give(section, options.length ? rng.weightedPick(options) : fallback);
    }
  }
  return assignments;
}

export function furnishFacility(
  definition: LocationDefinition,
  { template, plan, content }: FacilityGeneration,
  graph: SectionGraph,
  tiles: Uint16Array,
  doors: Record<number, Door>,
  entities: LocationState["entities"],
  occupied: ReadonlySet<number>,
  spawn: Spawn,
  floor: number,
  lockControls: readonly number[] = [],
) {
  const level = template.levels.find(({ id }) => id === definition.id);
  const levelPlan = plan.levels[definition.id];
  const roles = content.roomRoles;
  if (
    !level ||
    !levelPlan ||
    !roles ||
    !graph.sections.length ||
    definition.source.kind === "map"
  ) {
    return;
  }
  const grid = definition.source;
  const rng = new Rng(createRngState(levelPlan.seed));
  const at = (point: Point) => cellIndex(point, grid.width);
  const zoneIds = assignZones(graph, graph.byCell[at(definition.entry)]!, level.zones);
  const gates = new Set(
    graph.openings
      .filter(({ door, a, b }) => door && zoneIds[a] !== zoneIds[b])
      .map(({ position }) => at(position)),
  );
  for (const cell of gates) {
    doors[cell]!.gate = true;
  }
  const accessibleFloor = template.switch
    ? reachableCells(grid, definition.entry, (cell) =>
        doors[cell] ? !doors[cell]?.locked : content.tiles[tiles[cell]!]?.passable === true,
      )
    : new Set<number>();
  const controlRoles = new Set(
    [template.generatorRole, template.switchboardRole].filter((role) => role !== undefined),
  );
  const sceneRooms: { id: string; room: number }[] = [];
  const rooms = placeRoles(
    graph,
    zoneIds,
    level.zones,
    roles,
    template.fallback,
    gates,
    grid,
    rng,
    controlRoles,
    accessibleFloor,
    plan.traces?.scenes[definition.id] ?? [],
    sceneRooms,
  );
  const facility: FacilityMap = {
    id: template.id,
    rooms,
    byCell: Uint16Array.from(graph.byCell, (id) => id + 1),
    signs: {},
    lamps: {},
    revealed: {},
    spoken: {},
  };
  const power: Record<string, boolean> = Object.fromEntries(
    template.switch ? level.zones.map(({ id }) => [id, !levelPlan.off.includes(id)]) : [],
  );
  const roomAt = (cell: number) => rooms[graph.byCell[cell]!];
  const doorCells = new Set(Object.keys(doors).map(Number));
  const fixtureBlocks = new Set(
    Object.values(entities).flatMap((entity) =>
      entity.position &&
      (entity.terminal ||
        (entity.object && content.objects?.[entity.object]?.pushStrength !== undefined))
        ? [at(entity.position)]
        : [],
    ),
  );
  const passable = (cell: number) =>
    !fixtureBlocks.has(cell) &&
    (doors[cell]
      ? !doors[cell]?.locked && !doors[cell]?.powered
      : content.tiles[tiles[cell]!]?.passable === true);
  const protectedRooms = new Set(lockControls.map((cell) => graph.byCell[cell]!));
  const keepClear = new Set(lockControls.flatMap((cell) => [cell, ...cardinalCells(grid, cell)]));
  for (const room of rooms) {
    for (const door of room.doors) {
      if (graph.sections[room.id]?.kind === "room") {
        facility.signs[door] = room.id;
      }
    }
    const furniture = roles[room.role]?.furniture;
    if (!furniture?.length) {
      continue;
    }
    const isRoom = graph.sections[room.id]?.kind === "room";
    const interior = room.cells.filter((cell) => !doorCells.has(cell) && tiles[cell] === floor);
    const center = interior.length
      ? interior.reduce(
          (sum, cell) => {
            const point = cellPoint(cell, grid.width);
            return { x: sum.x + point.x / interior.length, y: sum.y + point.y / interior.length };
          },
          { x: 0, y: 0 },
        )
      : definition.entry;
    const entrances = new Set(room.doors.flatMap((cell) => cardinalCells(grid, cell)));
    for (const rule of furniture) {
      if (!isRoom && (rule.tile === undefined || !content.tiles[rule.tile]?.passable)) {
        continue;
      }
      const count = rule.perArea
        ? Math.min(rule.count, Math.max(1, Math.floor(interior.length / rule.perArea)))
        : rule.count;
      const free = interior.filter(
        (cell) =>
          !occupied.has(cell) &&
          !entrances.has(cell) &&
          !keepClear.has(cell) &&
          tiles[cell] === floor,
      );
      const walls = (cell: number) =>
        cardinalCells(grid, cell).filter((next) => !content.tiles[tiles[next]!]?.passable).length;
      function rank(cell: number) {
        if (rule.at === "center") {
          return -distanceSquared(cellPoint(cell, grid.width), center);
        }
        if (rule.at === "door") {
          return -Math.min(
            ...room.doors.map((door) =>
              distanceSquared(cellPoint(cell, grid.width), cellPoint(door, grid.width)),
            ),
          );
        }
        if (rule.at === "near") {
          return cardinalCells(grid, cell).filter(
            (next) => occupied.has(next) || tiles[next] !== floor,
          ).length;
        }
        return rule.at === "corner" ? Number(walls(cell) >= 2) : Number(walls(cell) >= 1);
      }
      let placed = 0;
      for (const cell of rng.shuffle(free).sort((a, b) => rank(b) - rank(a))) {
        if (placed >= count) {
          break;
        }
        if (rule.tile !== undefined && !content.tiles[rule.tile]?.passable) {
          const traversable = new Set(
            room.cells.filter(
              (next) =>
                next !== cell &&
                !fixtureBlocks.has(next) &&
                (doorCells.has(next) || content.tiles[tiles[next]!]?.passable),
            ),
          );
          const start = traversable.values().next().value;
          if (
            start === undefined ||
            reachableCells(grid, cellPoint(start, grid.width), (next) => traversable.has(next))
              .size !== traversable.size
          ) {
            continue;
          }
        }
        if (rule.tile !== undefined) {
          tiles[cell] = rule.tile;
        } else if (rule.object) {
          spawn(cell, { object: rule.object });
        }
        placed += 1;
      }
    }
  }

  const switches: { cell: number; circuit: string }[] = [];
  if (!template.switch && !template.schematic) {
    return { facility, power, switches, sceneRooms };
  }
  const access = reachableCells(grid, definition.entry, passable);
  const controlCell = (
    preferred: (cell: number) => boolean,
    allowed: (cell: number) => boolean,
  ) => {
    const candidates = [...access].filter(
      (cell) =>
        !occupied.has(cell) && !doorCells.has(cell) && tiles[cell] === floor && allowed(cell),
    );
    return candidates.find(preferred) ?? candidates[0];
  };
  if (template.switch) {
    for (const { id } of level.zones) {
      const inZone = (cell: number) => roomAt(cell)?.zone === id;
      const cell =
        controlCell((cell) => inZone(cell) && controlRoles.has(roomAt(cell)?.role ?? ""), inZone) ??
        controlCell(
          () => true,
          () => true,
        );
      if (cell !== undefined) {
        spawn(cell, { object: template.switch, controls: { circuit: id } });
        switches.push({ cell, circuit: id });
        protectedRooms.add(graph.byCell[cell]!);
      }
    }
    if (
      (template.lift || plan.traces?.ending === "exit") &&
      definition.id === template.levels.at(-1)?.id &&
      !plan.legacy.includes(template.levels[0]!.id)
    ) {
      const cell = controlCell(
        (cell) => roomAt(cell)?.role === template.generatorRole,
        () => true,
      );
      if (cell !== undefined) {
        spawn(cell, { object: template.switch, controls: { circuit: MAIN_CIRCUIT } });
        switches.push({ cell, circuit: MAIN_CIRCUIT });
        protectedRooms.add(graph.byCell[cell]!);
      }
    }
  }
  if (template.schematic) {
    for (const { id } of level.zones) {
      const cell = controlCell(
        (cell) => roomAt(cell)?.zone === id,
        () => true,
      );
      if (cell !== undefined) {
        spawn(cell, { object: template.schematic, schematic: id });
        protectedRooms.add(graph.byCell[cell]!);
      }
    }
  }

  const branches = graph.openings
    .flatMap(({ door, position, a, b }) => {
      const cell = at(position);
      const room = [a, b].find(
        (id) => graph.sections[id]?.kind === "room" && graph.sections[id]?.deadEnd,
      );
      return door && room !== undefined && !protectedRooms.has(room) && !doors[cell]?.locked
        ? [{ cell, room }]
        : [];
    })
    .sort((a, b) => Number(gates.has(b.cell)) - Number(gates.has(a.cell)));
  const used = new Set<number>();
  const seal = (circuit: string, zone?: string) => {
    const branch = branches.find(
      ({ cell, room }) => !used.has(cell) && (zone === undefined || rooms[room]?.zone === zone),
    );
    if (branch) {
      used.add(branch.cell);
      doors[branch.cell]!.powered = { circuit };
    }
  };
  if (
    template.lift &&
    definition.id !== template.levels.at(-1)?.id &&
    !plan.legacy.includes(template.levels.at(-1)!.id)
  ) {
    for (let i = 0; i < template.lift.sealedRooms; i += 1) {
      seal(MAIN_CIRCUIT);
    }
  }
  for (const { circuit } of switches) {
    if (circuit !== MAIN_CIRCUIT) {
      seal(circuit, circuit);
    }
  }
  if (template.switch) {
    for (const [cell, tile] of tiles.entries()) {
      const circuit = roomAt(cell)?.zone;
      if (circuit && content.tiles[tile]?.light) {
        facility.lamps[cell] = { circuit };
      }
    }
    for (const entity of Object.values(entities)) {
      if (entity.terminal && entity.position) {
        const circuit = roomAt(at(entity.position))?.zone;
        if (circuit) {
          entity.powered = { circuit };
        }
      }
    }
  }
  return { facility, power, switches, sceneRooms };
}
