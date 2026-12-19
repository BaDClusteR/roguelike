import { standsInWay } from "../../rules/terrain";
import type { TraceTarget } from "../traces";
import { distanceSquared } from "../../core/geometry";
import type { Point } from "../../core/geometry";
import { cellIndex, cellPoint } from "../../core/grid";
import type { GridSize } from "../../core/grid";
import { createRngState, Rng } from "../../core/rng";
import type { LocationState } from "../../state/state";
import type { ContentRegistry } from "../../templates";
import { MAIN_CIRCUIT, roomLightCircuit } from "../facility";
import type {
  FacilityMap,
  FacilityPlan,
  FacilityRoom,
  FacilityTemplate,
  FacilityZone,
  FurnitureRule,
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
type Wardrobe = { readonly role: string; readonly target: number; readonly zone?: string };
type Spawn = (
  cell: number,
  entity: Omit<LocationState["entities"][number], "id" | "position">,
) => void;

export function assignZones(
  graph: SectionGraph,
  root: number,
  zones: readonly FacilityZone[],
  entryPost?: number,
  compactRole?: string,
  wardrobe?: { readonly role: string; readonly area: number },
  alternate?: Rng,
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
  const canReserveRooms = (start: number, required: number, needsCompact: boolean) => {
    let remaining = required;
    const reached = new Set([start]);
    for (const id of reached) {
      if (graph.sections[id]!.role === compactRole) {
        needsCompact = false;
      }
      if (graph.sections[id]!.kind === "room") {
        remaining -= 1;
      }
      if (remaining <= 0 && !needsCompact) {
        return true;
      }
      for (const next of links[id]!) {
        if (assigned[next] === -1) {
          reached.add(next);
        }
      }
    }
    return false;
  };
  const area = graph.sections.reduce((sum, section) => sum + section.area, 0);
  let consumed = 0;
  const fronts = zones.map((profile, zone) => {
    const desired = Math.floor((consumed * spine.length) / total);
    consumed += profile.area;
    const requiredRooms = profile.mandatory?.length ? profile.mandatory.length + 1 : 0;
    const needsCompact =
      compactRole !== undefined && profile.mandatory?.includes(compactRole) === true;
    const unassigned = (id: number) => assigned[id] === -1;
    const candidates =
      alternate && zone > 0
        ? alternate.shuffle([...previous.keys()].filter(unassigned))
        : spine.slice(desired).filter(unassigned);
    const seedWithRooms =
      (entryPost !== undefined || compactRole !== undefined) && zone > 0 && requiredRooms > 0
        ? (candidates.find((id) => canReserveRooms(id, requiredRooms, needsCompact)) ??
          [...previous.keys()].find(
            (id) => unassigned(id) && canReserveRooms(id, requiredRooms, needsCompact),
          ))
        : undefined;
    const seed = seedWithRooms ?? candidates[0] ?? [...previous.keys()].find(unassigned);
    const owned = new Set<number>();
    const cells = new Set<number>();
    function claim(id: number): void {
      owned.add(id);
      assigned[id] = zone;
    }
    if (seed !== undefined) {
      claim(seed);
      if (zone === 0 && entryPost !== undefined) {
        for (let id = entryPost; id >= 0 && !owned.has(id); id = previous.get(id) ?? -1) {
          claim(id);
        }
      }
      function claimNearest(wanted: (section: Section) => boolean): Section | undefined {
        const route = new Map([...owned].map((id) => [id, -1]));
        for (const [id] of route) {
          const section = graph.sections[id]!;
          if (assigned[id] === -1 && wanted(section)) {
            for (let next = id; next >= 0 && !owned.has(next); next = route.get(next)!) {
              claim(next);
            }
            return section;
          }
          for (const next of links[id]!) {
            if (assigned[next] === -1 && !route.has(next)) {
              route.set(next, id);
            }
          }
        }
      }
      if (needsCompact && ![...owned].some((id) => graph.sections[id]!.role === compactRole)) {
        claimNearest((section) => section.role === compactRole);
      }
      // Reserve nearby rooms for required roles before another zone can claim their approach.
      for (
        let number = [...owned].filter((id) => graph.sections[id]!.kind === "room").length;
        number < requiredRooms;
        number += 1
      ) {
        if (!claimNearest((section) => section.kind === "room")) {
          break;
        }
      }
      if (wardrobe && profile.mandatory?.includes(wardrobe.role)) {
        let space = 0;
        for (const id of owned) {
          const section = graph.sections[id]!;
          if (section.kind === "room" && section.area >= 40) {
            space += section.area;
          }
        }
        while (space < wardrobe.area) {
          const room = claimNearest((section) => section.kind === "room" && section.area >= 40);
          if (!room) {
            break;
          }
          space += room.area;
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
    const id = alternate
      ? zone.cells.values().next().value!
      : [...zone.cells].sort(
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
  entryRole?: string,
  compactRole?: string,
  fixedRooms: ReadonlyMap<number, string> = new Map(),
  wardrobes: readonly Wardrobe[] = [],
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
  const entryRoom = entryRole && graph.sections.find(({ role }) => role === entryRole);
  if (entryRoom && entryRole && roles[entryRole]) {
    const zone = zones[zoneIds[entryRoom.id]!]!;
    if (zone.mandatory?.includes(entryRole)) {
      assign(entryRoom, zone, entryRole);
    }
  }
  for (const [id, role] of fixedRooms) {
    if (!assignments[id]) {
      assign(graph.sections[id]!, zones[zoneIds[id]!]!, role);
    }
  }
  for (const { id, target } of scenes) {
    const section = graph.sections
      .filter((section) => {
        const zone = zones[zoneIds[section.id]!]!;
        return (
          (!assignments[section.id] ||
            (!!target.role && assignments[section.id]?.role === target.role)) &&
          !sceneRooms.some(({ room }) => room === section.id) &&
          section.kind === "room" &&
          (compactRole === undefined ||
            section.role !== compactRole ||
            target.role === compactRole) &&
          section.area >= (target.minArea ?? 8) &&
          (!target.zone || target.zone === zone.id) &&
          (!target.role ||
            zone.mandatory?.includes(target.role) ||
            zone.roles.some(({ id }) => id === target.role)) &&
          section.cells.some((point) => access.has(cellIndex(point, grid.width)))
        );
      })
      .sort(
        (a, b) =>
          Number(!!assignments[b.id]) - Number(!!assignments[a.id]) ||
          b.area - a.area ||
          a.distance - b.distance,
      )[0];
    if (section) {
      sceneRooms.push({ id, room: section.id });
      if (!assignments[section.id]) {
        // Reserve the room while allowing the normal zone rules to choose its role.
        assign(section, zones[zoneIds[section.id]!]!, target.role ?? fallback);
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
      if (role === compactRole && !fits(chosen)) {
        continue;
      }
      give(
        chosen,
        role,
        Object.entries(requirements(chosen, profile.requires))
          .filter(([, ok]) => !ok)
          .map(([key]) => key),
      );
    }
    const wardrobe = wardrobes.find(({ role }) => zone.mandatory?.includes(role));
    if (wardrobe) {
      const spare = sections
        .filter(
          (section) =>
            !assignments[section.id] &&
            section.kind === "room" &&
            section.area >= 40 &&
            section.role !== compactRole,
        )
        .sort((a, b) => b.area - a.area)[0];
      if (spare) {
        give(spare, wardrobe.role);
      }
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
  for (const { role: wardrobeRole, target, zone } of wardrobes) {
    const capacity = (id: number) => Math.floor(graph.sections[id]!.area / (zone ? 4 : 3));
    let lockers = assignments
      .filter((room) => room.role === wardrobeRole)
      .reduce((sum, room) => sum + capacity(room.id), 0);
    const protectedIds = new Set(sceneRooms.map(({ room }) => room));
    const candidates = graph.sections
      .filter((section) => {
        const assigned = assignments[section.id]!;
        return (
          section.kind === "room" &&
          section.area >= 40 &&
          (!zone || assigned.zone === zone) &&
          section.role !== compactRole &&
          assigned.role !== wardrobeRole &&
          !fixedRooms.has(section.id) &&
          !protectedIds.has(section.id) &&
          !zones[zoneIds[section.id]!]!.mandatory?.includes(assigned.role) &&
          section.cells.some((point) => access.has(cellIndex(point, grid.width)))
        );
      })
      .sort((a, b) => {
        const wardrobeZone = (section: Section) =>
          zones[zoneIds[section.id]!]!.mandatory?.includes(wardrobeRole);
        return Number(wardrobeZone(b)) - Number(wardrobeZone(a)) || b.area - a.area;
      });
    for (const section of candidates) {
      if (lockers >= target) {
        break;
      }
      assign(section, zones[zoneIds[section.id]!]!, wardrobeRole);
      lockers += capacity(section.id);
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
  entryRole?: string,
) {
  const level = template.levels.find(({ id }) => id === definition.id);
  const levelPlan = plan.levels[definition.id];
  const roomRoles = content.roomRoles;
  if (
    !level ||
    !levelPlan ||
    !roomRoles ||
    !graph.sections.length ||
    definition.source.kind === "map"
  ) {
    return;
  }
  const grid = definition.source;
  const rng = new Rng(createRngState(levelPlan.seed));
  const at = (point: Point) => cellIndex(point, grid.width);
  const theme = grid.kind === "facility" ? content.generationThemes?.[grid.theme] : undefined;
  const amenities = theme?.laboratoryAmenities;
  const toilets = amenities?.toilets;
  const sanitary = new Set(toilets ? [toilets.men, toilets.women, toilets.stall] : []);
  const compact = amenities?.compactRole;
  const support = amenities?.shift?.support;
  const security = amenities?.shift?.security;
  const guardRole = amenities?.shift?.guardRoom;
  const wardrobeRole = amenities?.shift && amenities.staffRoom;
  const wardrobeTarget =
    wardrobeRole && theme?.containmentAftermath
      ? theme.containmentAftermath.technicians.max +
        12 +
        (entryRole ? 0 : theme.containmentAftermath.guards.max)
      : 0;
  const roles = compact
    ? {
        ...roomRoles,
        [compact]: {
          ...roomRoles[compact]!,
          requires: { room: true as const, minArea: 9, maxArea: 16 },
          prefers: { template: compact },
          relax: [],
        },
      }
    : roomRoles;
  const caps = theme?.roomRoleCaps;
  const profiles = theme?.facilityZones?.[grid.kind === "facility" ? grid.depth : 0] ?? level.zones;
  const zones =
    caps || amenities
      ? profiles.map((zone, index) => ({
          ...zone,
          mandatory: [
            ...(zone.mandatory ?? []).map((role) =>
              role === template.traces?.cabinRole && amenities ? amenities.staffRoom : role,
            ),
            ...(support?.zone === zone.id ? [support.room] : []),
            ...(security && guardRole && index === 0 && !zone.mandatory?.includes(guardRole)
              ? [guardRole]
              : []),
            ...(amenities?.lightSwitch
              ? zone.roles.flatMap(({ id }) => (roomRoles[id]?.always ? [id] : []))
              : []),
            ...(index === 0 &&
            amenities?.locker &&
            !profiles.some((other) => other.mandatory?.includes(template.traces?.cabinRole ?? ""))
              ? [amenities.staffRoom]
              : []),
          ],
          roles: zone.roles
            .filter(({ id }) => id !== toilets?.generic)
            .map((role) => ({
              ...role,
              id:
                role.id === template.traces?.cabinRole && amenities ? amenities.staffRoom : role.id,
              max: Math.min(role.max ?? Infinity, caps?.[role.id] ?? Infinity),
            })),
        }))
      : profiles;
  const distantPost = theme?.laboratoryTerrain?.guardDistance;
  const entryPost =
    distantPost && entryRole
      ? graph.sections.find(({ role }) => role === entryRole)?.id
      : undefined;
  const partition = (alternate?: Rng) =>
    assignZones(
      graph,
      graph.byCell[at(definition.entry)]!,
      zones,
      entryPost,
      compact,
      wardrobeRole ? { role: wardrobeRole, area: wardrobeTarget * 3 + 80 } : undefined,
      alternate,
    );
  let zoneIds = partition();
  const wardrobes: Wardrobe[] = wardrobeRole
    ? [{ role: wardrobeRole, target: wardrobeTarget }]
    : [];
  if (support) {
    const zoneRandom = new Rng(createRngState(`${levelPlan.seed}:zones`));
    const proportions = (assignment: readonly number[]) => {
      const sizes = zones.map(() => 0);
      for (const { area, id } of graph.sections) {
        sizes[assignment[id]!]! += area;
      }
      return sizes;
    };
    const total = graph.sections.reduce((sum, section) => sum + section.area, 0);
    const areaWeight = zones.reduce((sum, zone) => sum + zone.area, 0);
    const deviation = (assignment: readonly number[]) => {
      const areas = proportions(assignment);
      return Math.max(
        ...zones.map(({ area }, index) =>
          Math.abs(1 - (areas[index]! * areaWeight) / (area * total)),
        ),
      );
    };
    let error = deviation(zoneIds);
    for (let attempt = 0; attempt < 10 && error > 0.35; attempt += 1) {
      const next = partition(zoneRandom);
      const difference = deviation(next);
      if (difference < error) {
        zoneIds = next;
        error = difference;
      }
    }
    const area = (zone: string) =>
      graph.sections.reduce(
        (sum, section) => sum + (zones[zoneIds[section.id]!]!.id === zone ? section.area : 0),
        0,
      );
    const workers = Math.round(
      (wardrobeTarget * area(support.zone)) / Math.max(1, area(support.researchZone)),
    );
    wardrobes.unshift({ role: support.room, target: workers, zone: support.zone });
  }
  const gates = new Set(
    graph.openings
      .filter(
        ({ door, a, b }) =>
          door &&
          zoneIds[a] !== zoneIds[b] &&
          !sanitary.has(graph.sections[a]?.role ?? "") &&
          !sanitary.has(graph.sections[b]?.role ?? ""),
      )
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
  const fixed = new Map(
    graph.sections.flatMap(({ id, role }) =>
      role && sanitary.has(role) ? [[id, role] as const] : [],
    ),
  );
  if (amenities?.terminalRoles) {
    for (const { position, terminal } of Object.values(entities)) {
      if (position && terminal) {
        const id = graph.byCell[at(position)]!;
        const role = graph.sections[id]?.role;
        if (id >= 0) {
          fixed.set(
            id,
            role && amenities.terminalRoles.includes(role) ? role : amenities.terminalRoles[0]!,
          );
        }
      }
    }
  }
  const rooms = placeRoles(
    graph,
    zoneIds,
    zones,
    roles,
    template.fallback,
    gates,
    grid,
    rng,
    controlRoles,
    accessibleFloor,
    plan.traces?.scenes[definition.id] ?? [],
    sceneRooms,
    entryRole,
    compact,
    fixed,
    wardrobes,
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
    template.switch ? profiles.map(({ id }) => [id, !levelPlan.off.includes(id)]) : [],
  );
  const roomAt = (cell: number) => rooms[graph.byCell[cell]!];
  const doorCells = new Set(Object.keys(doors).map(Number));
  const fixtureBlocks = new Set(
    Object.values(entities).flatMap((entity) =>
      entity.position && (entity.terminal || standsInWay(content, entity.object))
        ? [at(entity.position)]
        : [],
    ),
  );
  const passable = (cell: number) =>
    !fixtureBlocks.has(cell) &&
    (doors[cell]
      ? !doors[cell]?.locked && !doors[cell]?.powered
      : content.tiles[tiles[cell]!]?.passable === true);
  const protectedRooms = new Set([
    ...fixed.keys(),
    ...lockControls.map((cell) => graph.byCell[cell]!),
  ]);
  if (entryRole) {
    for (const section of graph.sections) {
      if (section.role === entryRole) {
        protectedRooms.add(section.id);
      }
    }
  }
  const keepClear = new Set(lockControls.flatMap((cell) => [cell, ...cardinalCells(grid, cell)]));
  const byWall = (cell: number) =>
    cardinalCells(grid, cell).some((next) => !doorCells.has(next) && tiles[next] === grid.wall);
  const storage = amenities?.storageRole;
  const workstations = amenities?.lightSwitch ? (content.traces?.incident?.workstations ?? []) : [];
  const placedWorkstations = new Set<string>();
  const staffZone = zones.find(
    (zone) => amenities && zone.mandatory?.includes(amenities.staffRoom),
  )?.id;
  const wardrobeArea = new Map(
    wardrobes.map(({ role }) => [
      role,
      rooms.reduce((area, room) => area + (room.role === role ? room.cells.length : 0), 0),
    ]),
  );
  const cargo = [theme?.barrel, amenities?.crate].filter((object) => object !== undefined);
  const cargoBudget = Math.max(4, Math.floor((grid.width * grid.height) / 2400));
  const stored = new Map<string, number>();
  const scattered = new Set<string>();
  const furnishingOrder = amenities
    ? [
        ...rng.shuffle(rooms.filter((room) => room.role === storage)),
        ...rooms.filter((room) => room.role !== storage),
      ]
    : rooms;
  function wallRows(cells: readonly number[]): number[] {
    const seats = new Set(cells);
    const rows: number[][] = [];
    for (const cell of cells) {
      for (const wall of [-1, 1, -grid.width, grid.width]) {
        const along = Math.abs(wall) === 1 ? grid.width : 1;
        const against = (index: number) => seats.has(index) && tiles[index + wall] === grid.wall;
        if (!against(cell) || against(cell - along)) {
          continue;
        }
        const row: number[] = [];
        for (let index = cell; against(index); index += along) {
          row.push(index);
        }
        rows.push(row);
      }
    }
    return [...new Set(rows.sort((a, b) => b.length - a.length).flat())];
  }
  function racks(cells: readonly number[], free: readonly number[]): number[] {
    const points = cells.map((cell) => cellPoint(cell, grid.width));
    const left = Math.min(...points.map(({ x }) => x));
    const right = Math.max(...points.map(({ x }) => x));
    const top = Math.min(...points.map(({ y }) => y));
    const bottom = Math.max(...points.map(({ y }) => y));
    const lying = right - left >= bottom - top;
    const [from, to] = lying ? [left, right] : [top, bottom];
    const [first, last] = lying ? [top, bottom] : [left, right];
    const middle = Math.floor((from + to) / 2);
    const seats = new Set(free);
    const rows: number[] = [];
    for (let row = first + 1; row < last; row += 2) {
      for (let along = from + 1; along < to; along += 1) {
        const cell = lying ? row * grid.width + along : along * grid.width + row;
        if (seats.has(cell) && !(to - from > 9 && along === middle)) {
          rows.push(cell);
        }
      }
    }
    return rows;
  }
  function lockerAisles(cells: readonly number[], free: readonly number[]): number[] {
    const points = cells.map((cell) => cellPoint(cell, grid.width));
    const left = Math.min(...points.map(({ x }) => x));
    const right = Math.max(...points.map(({ x }) => x));
    const top = Math.min(...points.map(({ y }) => y));
    const bottom = Math.max(...points.map(({ y }) => y));
    const seats = new Set(free);
    const rows: number[] = [];
    for (let y = top + 3; y + 1 <= bottom - 3; y += 4) {
      for (let x = left + 2; x <= right - 2; x += 1) {
        for (const row of [y, y + 1]) {
          const cell = row * grid.width + x;
          if (seats.has(cell)) {
            rows.push(cell);
          }
        }
      }
    }
    return [...new Set([...rows, ...wallRows(free)])];
  }
  for (const room of furnishingOrder) {
    for (const door of room.doors) {
      if (graph.sections[room.id]?.kind === "room") {
        facility.signs[door] = room.id;
      }
    }
    const isRoom = graph.sections[room.id]?.kind === "room";
    const wardrobe = wardrobes.find(({ role }) => role === room.role);
    let furniture = roles[room.role]?.furniture;
    if (amenities && isRoom) {
      furniture = (furniture ?? []).filter(
        (rule) =>
          !(rule.object && content.objects?.[rule.object]?.bed) &&
          (rule.tile !== amenities.lockerTile ||
            wardrobe ||
            room.role === amenities.staffRoom ||
            room.zone === staffZone),
      );
      const cargoRules: FurnitureRule[] = [];
      for (const object of cargo) {
        const stock = stored.get(object) ?? 0;
        if (room.role === storage && stock < cargoBudget) {
          cargoRules.push({
            object,
            at: "corner",
            count: Math.min(2, cargoBudget - stock),
            perArea: 42,
          });
        } else if (
          room.role !== storage &&
          room.role !== compact &&
          stock >= 3 &&
          !scattered.has(object) &&
          rng.chance(10)
        ) {
          cargoRules.push({ object, at: "corner", count: 1 });
          scattered.add(object);
        }
      }
      furniture = [...furniture, ...cargoRules];
      if (amenities.locker && (wardrobe || room.role === amenities.shift?.guardRoom)) {
        protectedRooms.add(room.id);
        furniture = [
          ...furniture.filter(({ tile }) => tile !== amenities.lockerTile),
          {
            tile: amenities.lockerTile,
            at: "wall",
            count: wardrobe
              ? Math.ceil(
                  (room.cells.length * (wardrobe.target + 6)) / wardrobeArea.get(room.role)!,
                )
              : (theme?.containmentAftermath?.guards.max ?? 0) + 2,
          },
        ];
      }
      if (room.id === entryPost && security) {
        furniture = [
          { terminal: security.journal, at: "wall", count: 1 },
          { terminal: security.monitor, at: "wall", count: 1 },
          ...furniture,
        ];
      }
      const workstation = workstations.find(
        ({ terminal, roles, zone }) =>
          !placedWorkstations.has(terminal) &&
          roles.includes(room.role) &&
          (zone === undefined || room.zone === zone),
      );
      if (workstation) {
        furniture = [{ terminal: workstation.terminal, at: "wall", count: 1 }, ...furniture];
      }
      if (
        amenities.terminalRoles?.includes(room.role) &&
        theme?.terminal?.length &&
        rng.chance(25) &&
        !Object.values(entities).some(
          ({ position, terminal }) => position && terminal && roomAt(at(position))?.id === room.id,
        )
      ) {
        furniture = [...furniture, { terminal: rng.pick(theme.terminal), at: "wall", count: 1 }];
      }
    }
    if (!furniture?.length) {
      continue;
    }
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
      const staffRows = amenities?.locker && rule.tile === amenities.lockerTile && !!wardrobe;
      const dining = amenities?.diningRole === room.role && rule.at === "center";
      const count = dining
        ? Math.max(1, Math.floor(interior.length / 12))
        : rule.perArea
          ? Math.min(rule.count, Math.max(1, Math.floor(interior.length / rule.perArea)))
          : rule.count;
      let free = interior.filter(
        (cell) =>
          !occupied.has(cell) &&
          !entrances.has(cell) &&
          !keepClear.has(cell) &&
          tiles[cell] === floor,
      );
      if (dining && rule.at === "center") {
        const points = interior.map((cell) => cellPoint(cell, grid.width));
        const left = Math.min(...points.map(({ x }) => x));
        const top = Math.min(...points.map(({ y }) => y));
        const right = Math.max(...points.map(({ x }) => x));
        const bottom = Math.max(...points.map(({ y }) => y));
        const tables = free.filter((cell) => {
          const { x, y } = cellPoint(cell, grid.width);
          return (
            x > left &&
            x < right &&
            y > top &&
            y < bottom &&
            (x - left - 1) % 3 === 0 &&
            (y - top - 1) % 3 === 0
          );
        });
        if (tables.length) {
          free = tables;
        }
      }
      if (amenities && rule.at === "wall" && !staffRows) {
        free = free.filter(byWall);
      }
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
      const variety =
        rule.variant && new Rng(createRngState(`${levelPlan.seed}:furniture ${room.id}`));
      let placed = 0;
      const ranked = staffRows
        ? lockerAisles(interior, free)
        : rule.at === "rows"
          ? racks(interior, free)
          : amenities && rule.tile === amenities.lockerTile && room.role === amenities.staffRoom
            ? wallRows(rng.shuffle(free))
            : rng
                .shuffle(free)
                .map((cell) => ({ cell, score: rank(cell) }))
                .sort((a, b) => b.score - a.score)
                .map(({ cell }) => cell);
      const blocks =
        (rule.tile !== undefined && !content.tiles[rule.tile]?.passable) ||
        (amenities && standsInWay(content, rule.object)) ||
        (!!rule.object && !!content.objects?.[rule.object]?.solid) ||
        !!rule.terminal;
      for (const cell of ranked) {
        if (placed >= count) {
          break;
        }
        if (blocks) {
          const traversable = new Set(
            room.cells.filter(
              (next) =>
                next !== cell &&
                !fixtureBlocks.has(next) &&
                (doorCells.has(next) || content.tiles[tiles[next]!]?.passable),
            ),
          );
          const start = traversable.values().next().value;
          const fixtures = amenities
            ? [
                cell,
                ...room.cells.filter(
                  (next) => fixtureBlocks.has(next) || tiles[next] === amenities.lockerTile,
                ),
              ]
            : [];
          if (
            start === undefined ||
            reachableCells(grid, cellPoint(start, grid.width), (next) => traversable.has(next))
              .size !== traversable.size ||
            fixtures.some(
              (fixture) => !cardinalCells(grid, fixture).some((next) => traversable.has(next)),
            )
          ) {
            continue;
          }
        }
        if (rule.tile !== undefined) {
          tiles[cell] =
            rule.variant && variety?.chance(rule.variant.chance) ? rule.variant.tile : rule.tile;
        } else if (rule.terminal) {
          spawn(cell, { terminal: rule.terminal });
          placedWorkstations.add(rule.terminal);
          fixtureBlocks.add(cell);
        } else if (rule.object) {
          spawn(cell, { object: rule.object });
          if (blocks) {
            fixtureBlocks.add(cell);
          }
          if (room.role === storage && cargo.includes(rule.object)) {
            stored.set(rule.object, (stored.get(rule.object) ?? 0) + 1);
          }
        }
        placed += 1;
      }
    }
  }

  const switches: { cell: number; circuit: string }[] = [];
  if (!template.switch && !template.schematic) {
    return { facility, power, switches, sceneRooms };
  }
  let access = reachableCells(grid, definition.entry, passable);
  const controlCandidates = (allowed: (cell: number) => boolean) =>
    [...access].filter(
      (cell) =>
        !occupied.has(cell) && !doorCells.has(cell) && tiles[cell] === floor && allowed(cell),
    );
  const controlCell = (
    preferred: (cell: number) => boolean,
    allowed: (cell: number) => boolean,
  ) => {
    const candidates = controlCandidates(allowed);
    return candidates.find(preferred) ?? candidates[0];
  };
  const guard = entryPost === undefined ? undefined : rooms[entryPost];
  if (security && guard?.doors.length && template.switch) {
    const securityRng = new Rng(createRngState(`${levelPlan.seed}:guard doors`));
    const shut = securityRng.chance(70);
    const portals = new Set(guard.doors);
    const outside = reachableCells(
      grid,
      definition.entry,
      (cell) => !portals.has(cell) && passable(cell),
    );
    const candidates = controlCandidates((cell) => outside.has(cell) && byWall(cell))
      .map((cell) => ({
        cell,
        distance: Math.min(
          ...guard.doors.map((door) =>
            distanceSquared(cellPoint(cell, grid.width), cellPoint(door, grid.width)),
          ),
        ),
      }))
      .filter(({ distance }) => distance >= 18 ** 2)
      .sort((a, b) => b.distance - a.distance);
    if (shut && candidates.length) {
      const { cell } = securityRng.pick(candidates.slice(0, 20));
      power[security.doorCircuit] = false;
      for (const door of guard.doors) {
        doors[door] = { ...doors[door]!, open: false, powered: { circuit: security.doorCircuit } };
        tiles[door] = doors[door]!.closedTile;
      }
      access = outside;
      spawn(cell, { object: template.switch, controls: { circuit: security.doorCircuit } });
      switches.push({ cell, circuit: security.doorCircuit });
      protectedRooms.add(graph.byCell[cell]!);
    }
  }
  if (template.switch) {
    const equipmentTypes = new Set(
      [...controlRoles].flatMap(
        (role) => roles[role]?.furniture?.flatMap(({ object }) => (object ? [object] : [])) ?? [],
      ),
    );
    const equipment = new Set(
      Object.values(entities).flatMap(({ object, position }) =>
        position && object && equipmentTypes.has(object) ? [at(position)] : [],
      ),
    );
    const byEquipment = (cell: number) =>
      cardinalCells(grid, cell).some((next) => equipment.has(next));
    const switchCell = (
      preferred: (cell: number) => boolean,
      allowed: (cell: number) => boolean,
    ) => {
      const candidates = controlCandidates(byWall);
      const local = candidates.filter(allowed);
      return (
        local.find((cell) => preferred(cell) && byEquipment(cell)) ??
        local.find(preferred) ??
        local.find(byEquipment) ??
        local[0] ??
        candidates.find(byEquipment) ??
        candidates[0] ??
        controlCell(preferred, allowed) ??
        controlCandidates(() => true)[0]
      );
    };
    let usedAlcove = false;
    for (const { id } of profiles) {
      const inZone = (cell: number) => roomAt(cell)?.zone === id;
      const alcove =
        amenities && !usedAlcove && rng.chance(35)
          ? controlCandidates(
              (cell) =>
                inZone(cell) &&
                graph.sections[graph.byCell[cell]!]?.kind === "corridor" &&
                cardinalCells(grid, cell).filter(passable).length === 1 &&
                cardinalCells(grid, cell).some(
                  (next) => tiles[next] === theme?.laboratoryTerrain?.caveIn,
                ),
            )[0]
          : undefined;
      const cell =
        alcove ?? switchCell((cell) => controlRoles.has(roomAt(cell)?.role ?? ""), inZone);
      if (cell !== undefined) {
        if (alcove !== undefined && "wall" in grid) {
          const cap = cardinalCells(grid, alcove).find(
            (next) => tiles[next] === theme?.laboratoryTerrain?.caveIn,
          );
          if (cap !== undefined) {
            tiles[cap] = grid.wall;
            usedAlcove = true;
          }
        }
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
      const cell = switchCell(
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
    for (const { id } of profiles) {
      const cell = controlCell(
        (cell) => roomAt(cell)?.zone === id,
        (cell) => !amenities || graph.sections[graph.byCell[cell]!]?.kind !== "room",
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
    const lightingSwitch = amenities?.lightSwitch;
    if (lightingSwitch) {
      const local = new Rng(createRngState(`${levelPlan.seed}:room lighting`));
      const roomsWithLamps = new Set(
        [...tiles.keys()].flatMap((cell) =>
          content.tiles[tiles[cell]!]?.hiddenLight ? [roomAt(cell)?.id] : [],
        ),
      );
      const candidates = rooms.filter(
        (room) =>
          graph.sections[room.id]?.kind === "room" &&
          room.doors.length &&
          roomsWithLamps.has(room.id) &&
          roomRoles[room.role]?.lightSwitch,
      );
      for (const room of local.shuffle(candidates).slice(0, 4)) {
        const cell = room.doors
          .flatMap((door) => cardinalCells(grid, door))
          .flatMap((near) => [near, ...cardinalCells(grid, near)])
          .find(
            (cell) =>
              roomAt(cell)?.id === room.id &&
              !occupied.has(cell) &&
              !doorCells.has(cell) &&
              tiles[cell] === floor &&
              byWall(cell),
          );
        if (cell !== undefined) {
          const circuit = roomLightCircuit(room.id);
          power[circuit] = local.chance(42);
          spawn(cell, {
            object: lightingSwitch,
            controls: { circuit },
            powered: { circuit: room.zone },
          });
        }
      }
    }
    for (const [cell, tile] of tiles.entries()) {
      const room = roomAt(cell);
      const circuit = room?.zone;
      if (circuit && content.tiles[tile]?.light) {
        const local = roomLightCircuit(room!.id);
        facility.lamps[cell] = {
          circuit,
          ...(Object.hasOwn(power, local) && { roomCircuit: local }),
        };
      }
    }
    for (const entity of Object.values(entities)) {
      if (
        entity.terminal &&
        entity.position &&
        entity.terminal !== security?.journal &&
        entity.terminal !== security?.monitor
      ) {
        const circuit = roomAt(at(entity.position))?.zone;
        if (circuit) {
          entity.powered = { circuit };
        }
      }
    }
  }
  return { facility, power, switches, sceneRooms };
}
