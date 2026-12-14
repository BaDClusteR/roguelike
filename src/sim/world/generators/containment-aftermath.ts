import { scorchBlastSurfaces } from "../../commands/blast";
import { chebyshevDistance } from "../../core/geometry";
import { cellIndex, cellPoint, neighbors } from "../../core/grid";
import type { TemplateId } from "../../core/ids";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import type { RngState } from "../../core/rng";
import { blastRings } from "../../rules/blast";
import { initializeInventory } from "../../rules/items";
import { BLOOD_CELL_CAPACITY, BLOOD_POOL_MIN } from "../../state/blood";
import type { Corpse } from "../../state/blood";
import type { Entity, LocationState } from "../../state/state";
import type { ItemInstance } from "../../state/items";
import { protectedIncidentDoor } from "./containment";
import type { ContainmentIncident, IncidentSite } from "./containment";
import type { StaffMember } from "../traces";
import type { IncidentRoute } from "../incident";
import { incidentMinute, shiftCallout } from "../incident";
import type { GenerationTheme } from "./dungeon";
import { containmentFlow, UNREACHABLE } from "./containment-flow";
import { containmentFronts } from "./containment-fronts";
import { incidentRoutes } from "./incident-routes";
import { raiderVisits, raiderPda } from "./raiders";
import { placeIncidentCorrespondence } from "./incident-correspondence";
import { cardinalCells } from "./sections";

interface PopulationRange {
  readonly min: number;
  readonly max: number;
}

export interface ContainmentAftermath {
  readonly technicians: PopulationRange;
  readonly guards: PopulationRange;
  readonly mutants: number;
  readonly breaches?: false;
}

export function generateContainmentAftermath(
  incident: ContainmentIncident,
  counts: ContainmentAftermath,
  site: IncidentSite,
  random: RngState,
  shift?: NonNullable<GenerationTheme["laboratoryAmenities"]>["shift"],
  terminalRoles: readonly string[] = [],
) {
  const { entry, serviceExit, map, graph, plan, occupied, reserved, content, location } = site;
  const history = shift?.narrative && plan.traces?.incident;
  const rng = new Rng(random);
  const { width } = location;
  const at = (point: typeof entry) => cellIndex(point, width);
  const point = (cell: number) => cellPoint(cell, width);
  const doors = location.doors ?? {};
  const floor = (cell: number) => {
    const tile = content.tiles[location.tiles[cell]!];
    return tile?.passable && tile.stainSurface === "floor";
  };
  const obstacles = new Set(
    Object.values(location.entities).flatMap(({ position, actor, object, terminal }) =>
      position &&
      (actor || terminal || (object && content.objects?.[object]?.pushStrength !== undefined))
        ? [at(position)]
        : [],
    ),
  );
  const open = Uint8Array.from(location.tiles, (_, cell) =>
    Number(
      !obstacles.has(cell) &&
        (!!doors[cell] || content.tiles[location.tiles[cell]!]?.passable === true),
    ),
  );
  const flow = containmentFlow(location);
  const escape = new Uint16Array(open.length);
  const exits = [at(entry), ...(serviceExit ? [at(serviceExit)] : [])];
  flow([at(entry)], open, escape);
  const cells = [...location.tiles.keys()].filter(
    (cell) => !doors[cell] && !reserved.has(cell) && !occupied.has(cell) && floor(cell),
  );
  const points = new Map(cells.map((cell) => [cell, point(cell)]));
  const fronts =
    counts.breaches === false
      ? []
      : containmentFronts(
          location,
          map,
          doors,
          open,
          escape,
          (cell) => points.has(cell),
          shift?.outbreakOrigin
            ? ["cells"]
            : history && history.scenario === "service"
              ? (content.traces?.incident?.serviceRoles ?? incident.rooms)
              : incident.rooms,
          flow,
          rng,
        );
  flow(exits, open, escape);
  const arena: LocationState = {
    id: location.id,
    width,
    height: location.height,
    tiles: location.tiles.slice(),
    explored: new Uint8Array(0),
    entities: {},
    blood: {},
    soot: {},
  };
  const doorStates: Record<number, boolean> = {};
  for (const { door, outside } of fronts) {
    const portal = doors[door]!;
    const radius = incident.alarmBlast?.radius ?? 2;
    // Flood from the breach for the old blast, even if its game puzzle closes it again.
    arena.tiles[door] = portal.openTile;
    const rings = blastRings(content, arena, point(door), radius);
    const covered = new Map(
      rings.flatMap((ring, band) => ring.map((pos) => [at(pos), band] as const)),
    );
    scorchBlastSurfaces(content, arena, rings.flat(), covered);
    if (protectedIncidentDoor(portal)) {
      arena.tiles[door] = portal.closedTile;
    } else {
      doorStates[door] = true;
    }
    arena.soot![outside] = true;
  }

  const corpses: Corpse[] = [];
  const skeleton = (date = history ? history.start : undefined) => {
    const today = content.calendar;
    if (!today || !date) {
      return undefined;
    }
    const anniversary =
      today.month > date.month || (today.month === date.month && today.day >= date.day);
    const years = today.year - date.year - (anniversary ? 0 : 1);
    return years >= 5 ? true : undefined;
  };
  const survivors: { entity: Entity; cost: number }[] = [];
  const used = new Set<number>();
  const section = (cell: number) => graph.sections[graph.byCell[cell]!];
  const room = (cell: number) => map.rooms[graph.byCell[cell]!];
  const interiors = cells.filter((cell) => section(cell)?.kind === "room");
  const workplaces = interiors.filter((cell) =>
    incident.staffZones.includes(room(cell)?.zone ?? ""),
  );
  const technical = interiors.filter((cell) => room(cell)?.zone === incident.technicalZone);
  const halls = cells.filter((cell) => section(cell)?.kind !== "room");
  const securityZone = map.rooms.find(({ role }) => role === incident.guardPost)?.zone;
  const security = securityZone ? cells.filter((cell) => room(cell)?.zone === securityZone) : [];
  const corpseDistance = new Uint16Array(open.length).fill(100);
  const occupiedRooms = new Set<number>();
  const jitter = Uint8Array.from(location.tiles, () => rng.int(0, 15));
  let nextId = 1;

  function spread(pool: readonly number[], spacing: Uint16Array, sceneRooms: ReadonlySet<number>) {
    let best: number | undefined;
    let score = -1;
    for (const cell of pool) {
      if (used.has(cell)) {
        continue;
      }
      const newRoom = section(cell)?.kind === "room" && !sceneRooms.has(graph.byCell[cell]!);
      const value = Math.min(spacing[cell]!, 19) * 4 + (newRoom ? 21 : 0) + jitter[cell]!;
      if (value > score) {
        best = cell;
        score = value;
      }
    }
    return best;
  }

  function remember(cell: number, spacing: Uint16Array, sceneRooms: Set<number>): void {
    used.add(cell);
    sceneRooms.add(graph.byCell[cell]!);
    const origin = points.get(cell)!;
    for (const [other, position] of points) {
      spacing[other] = Math.min(spacing[other]!, chebyshevDistance(origin, position));
    }
  }

  function blood(cell: number, id: TemplateId, amount: number): void {
    const color = content.creatures[id]?.blood?.color;
    if (color && floor(cell)) {
      const stains = arena.blood!;
      const before = stains[cell];
      stains[cell] = {
        color,
        amount: Math.min(
          BLOOD_CELL_CAPACITY,
          amount + (before && "amount" in before ? before.amount : 0),
        ),
      };
    }
  }

  function crawlFrom(body: number, length: number): number[] | undefined {
    const trail = [body];
    function reach(cell: number): boolean {
      if (trail.length === length + 1) {
        return true;
      }
      const next = rng
        .shuffle(neighbors(location, point(cell)).map(at))
        .filter(
          (step) => points.has(step) && !used.has(step) && escape[step] === escape[cell]! + 1,
        );
      for (const step of next) {
        trail.push(step);
        if (reach(step)) {
          return true;
        }
        trail.pop();
      }
      return false;
    }
    return escape[body] === UNREACHABLE || !reach(body) ? undefined : trail.reverse();
  }

  const guardGun = content.creatures[incident.guard]?.startingItems?.find(
    ({ templateId }) => content.items?.[templateId]?.kind === "ranged",
  );
  function addFloorItem(cell: number, item: ItemInstance): void {
    const id = nextId++;
    arena.entities[id] = { id, position: point(cell), item: { ...item, id } };
  }
  function scene(
    id: TemplateId,
    pool: readonly number[],
    guard: boolean,
    person?: StaffMember,
    route?: IncidentRoute,
  ): void {
    const lost = route?.events.find(({ kind }) => kind === "loss");
    for (const event of route?.events ?? []) {
      if (event.kind === "wound") {
        blood(event.cell, id, 3);
      }
      if (event === lost && guard && guardGun) {
        addFloorItem(event.cell, { id: 0, templateId: guardGun.templateId, count: 1, loaded: 1 });
      }
    }
    if (route?.outcome === "escaped") {
      return;
    }
    const cell =
      route?.end ??
      spread(pool, corpseDistance, occupiedRooms) ??
      spread(cells, corpseDistance, occupiedRooms);
    if (cell === undefined) {
      return;
    }
    if (route) {
      used.add(cell);
    } else {
      remember(cell, corpseDistance, occupiedRooms);
    }
    const badge = content.traces?.materials.badge;
    if (person && shift && badge) {
      const staff = { facility: plan.id, id: person.id };
      const body = nextId++;
      const identity = {
        id: nextId++,
        templateId: badge,
        count: 1,
        staff,
      };
      if (person.fate === "wanders") {
        const entity: Entity = {
          id: body,
          templateId: guard ? incident.shooter : incident.intruder.id,
          position: point(cell),
          staff,
          actor: { nextActAt: 0 },
        };
        initializeInventory(content, entity, () => nextId++);
        entity.inventory ??= { items: [] };
        entity.inventory.items.push(identity);
        const gun = entity.inventory.items.find(
          ({ templateId }) => content.items?.[templateId]?.kind === "ranged",
        );
        if (gun) {
          entity.equipment = { hand: gun.id };
        }
        survivors.push({ entity, cost: incident.intruder.cost });
        blood(cell, id, rng.int(1, 3));
        return;
      }
      arena.entities[body] = {
        id: body,
        position: point(cell),
        object: shift.remains,
        templateId: id,
        staff,
        container: true,
        inventory: {
          items: [
            {
              ...identity,
              readable: {
                id: `${location.id}.badge.${person.id}`,
                template: "badge",
                params: {
                  staff: { kind: "staff", staff, field: "name" },
                  job: { kind: "staff", staff, field: "job" },
                },
              },
            },
          ],
        },
      };
    }
    corpses.push({ position: point(cell), templateId: id, skeleton: skeleton() });
    if (route) {
      blood(cell, id, rng.int(BLOOD_POOL_MIN, BLOOD_CELL_CAPACITY));
      return;
    }
    const crawl = rng.chance(guard ? 75 : 56) ? crawlFrom(cell, rng.int(5, 6)) : undefined;
    if (crawl) {
      for (const [step, mark] of crawl.slice(0, -1).entries()) {
        blood(mark, id, step === 0 ? 2 : 1);
        used.add(mark);
      }
      blood(cell, id, rng.int(BLOOD_POOL_MIN, BLOOD_CELL_CAPACITY));
      if (guard && guardGun && rng.chance(80)) {
        const itemId = nextId++;
        const mark = crawl[rng.int(1, crawl.length - 2)]!;
        arena.entities[itemId] = {
          id: itemId,
          position: point(mark),
          item: {
            id: itemId,
            templateId: guardGun.templateId,
            count: 1,
            loaded: rng.int(0, Math.min(2, guardGun.loaded ?? 0)),
          },
        };
      }
    } else {
      const remains = rng.chance(56);
      blood(cell, id, remains ? BLOOD_CELL_CAPACITY : rng.int(2, BLOOD_POOL_MIN));
      const around = rng.shuffle(
        neighbors(location, point(cell))
          .map(at)
          .filter((next) => points.has(next) && !used.has(next)),
      );
      for (const splash of around.slice(0, remains ? 3 : 1)) {
        blood(splash, id, rng.int(1, 3));
      }
    }
  }

  const jobs = content.facilities?.find(({ id }) => id === plan.id)?.traces?.staff;
  const staffHere = history
    ? (plan.traces?.staff.filter(
        ({ id, work }) => work.level === location.id && history.people[id],
      ) ?? [])
    : [];
  const isGuard = (person: StaffMember) =>
    shift?.guardJobs.includes(jobs?.[Number(person.job)]?.title ?? "");
  const routeRandom = new Rng(createRngState(deriveSeed(plan.levels[location.id]!.seed, "routes")));
  const out = new Set(history?.pairs.filter(shiftCallout).map(({ first }) => first));
  const onShift = staffHere.filter(({ id }) => !out.has(id));
  const narrative =
    history && onShift.length
      ? incidentRoutes(
          history,
          onShift,
          new Set(onShift.filter(isGuard).map(({ id }) => id)),
          site,
          exits,
          open,
          cells,
          incident.guardPost,
          routeRandom,
        )
      : undefined;
  if (history && narrative) {
    const hunters = new Rng(createRngState(deriveSeed(plan.levels[location.id]!.seed, "hunts")));
    const invasion = incidentMinute(history, location.id, "intrusion");
    const victims = narrative.routes.filter(({ at }) => at > invasion);
    const encounterCells = new Set(victims.map(({ end }) => end));
    const hunted = new Set<string>();
    for (let i = 0; i < Math.min(3, Math.ceil(counts.mutants / 3)); i += 1) {
      const options = victims.filter(({ staff }) => !hunted.has(staff));
      if (!options.length) {
        break;
      }
      const selected = hunters.pick(options);
      const unreachable =
        selected.outcome === "escaped" ||
        selected.outcome === "shelter" ||
        selected.events.some(({ kind }) => kind === "trapped");
      const alternatives = options.filter(
        (route) =>
          route !== selected &&
          route.outcome !== "escaped" &&
          route.outcome !== "shelter" &&
          chebyshevDistance(point(route.end), point(selected.end)) < 20,
      );
      const target = unreachable ? alternatives.length && hunters.pick(alternatives) : selected;
      if (!target || !hunters.chance(68)) {
        continue;
      }
      hunted.add(target.staff);
      const person = onShift.find(({ id }) => id === target.staff)!;
      if (isGuard(person) && hunters.chance(28)) {
        const nearby = cardinalCells(location, target.end).filter(
          (near) => points.has(near) && !encounterCells.has(near) && !used.has(near),
        );
        if (nearby.length) {
          const cell = hunters.pick(nearby);
          used.add(cell);
          corpses.push({
            position: point(cell),
            templateId: incident.intruder.id,
            skeleton: skeleton(),
          });
          blood(cell, incident.intruder.id, BLOOD_POOL_MIN);
          continue;
        }
      }
      const previous = target.events.find(
        ({ kind, minute }) => kind === "wound" && minute >= invasion,
      );
      const cell = previous?.cell ?? target.start;
      const minute = previous?.minute ?? Math.max(invasion, target.at - 2);
      const fatal =
        target.outcome !== "turned" &&
        !encounterCells.has(cell) &&
        !used.has(cell) &&
        hunters.chance(45);
      if (fatal) {
        encounterCells.add(cell);
      }
      const events = target.events.filter((event) => !fatal || event.minute <= minute);
      if (!previous) {
        events.push({ kind: "wound", cell, minute });
        events.sort((a, b) => a.minute - b.minute);
      }
      narrative.routes[narrative.routes.indexOf(target)] = {
        ...target,
        ...(fatal && { end: cell, at: minute }),
        events,
      };
    }
    for (const [index, route] of narrative.routes.entries()) {
      const person = onShift[index]!;
      const guard = isGuard(person) === true;
      scene(guard ? incident.guard : incident.technician, cells, guard, person, route);
    }
    for (const cell of narrative.closed) {
      doorStates[cell] = false;
    }
    const logCell = cells.find((cell) => !used.has(cell) && escape[cell]! <= 12) ?? cells[0]!;
    placeIncidentCorrespondence(
      history,
      site,
      staffHere,
      narrative.routes,
      terminalRoles,
      addFloorItem,
      logCell,
      routeRandom,
      shift?.security?.journal,
      (person, item) => {
        const owner =
          Object.values(arena.entities).find(({ staff }) => staff?.id === person.id) ??
          survivors.find(({ entity }) => entity.staff?.id === person.id)?.entity;
        if (!owner) {
          return false;
        }
        (owner.inventory ??= { items: [] }).items.push({ ...item, id: nextId++ });
        return true;
      },
    );
    for (const route of narrative.routes) {
      for (const { kind, cell } of route.events) {
        if (kind !== "loss" || !content.traces?.materials.loot) {
          continue;
        }
        const present = Object.values(arena.entities).some(
          (entity) => entity.item && entity.position && cellIndex(entity.position, width) === cell,
        );
        if (!present) {
          addFloorItem(cell, {
            id: 0,
            templateId: content.traces.materials.loot,
            count: 1,
            staff: { facility: plan.id, id: route.staff },
          });
        }
      }
    }
  } else {
    const losses =
      shift &&
      plan.traces?.staff.filter(
        (person) =>
          person.work.level === location.id &&
          (person.fate === "died" || person.fate === "wanders") &&
          jobs?.[Number(person.job)]?.count === 0,
      );
    const labStaff = losses?.filter((person) =>
      shift?.technicianJobs.includes(jobs![Number(person.job)]!.title),
    );
    const guardStaff = losses?.filter((person) =>
      shift?.guardJobs.includes(jobs![Number(person.job)]!.title),
    );
    const supportStaff = losses?.filter((person) =>
      shift?.support?.jobs.includes(jobs![Number(person.job)]!.title),
    );
    const staff = labStaff?.length ?? rng.int(counts.technicians.min, counts.technicians.max);
    for (let index = 0; index < staff; index += 1) {
      const slot = index % 10;
      scene(
        incident.technician,
        slot < 8 ? workplaces : slot === 8 ? technical : halls,
        false,
        labStaff?.[index],
      );
    }
    const guards = guardStaff?.length ?? rng.int(counts.guards.min, counts.guards.max);
    for (let index = 0; index < guards; index += 1) {
      const pool = index % 3 === 0 ? security : index % 3 === 1 ? halls : interiors;
      scene(incident.guard, pool, true, guardStaff?.[index]);
    }
    for (const person of supportStaff ?? []) {
      scene(incident.technician, technical, false, person);
    }
  }

  const mutantDistance = new Uint16Array(open.length).fill(100);
  const huntedRooms = new Set<number>();
  const lurks = interiors.filter((cell) =>
    exits.every((exit) => chebyshevDistance(point(exit), points.get(cell)!) > 7),
  );
  const existing = Object.values(location.entities).filter(
    ({ actor, templateId }) =>
      actor && (templateId === incident.intruder.id || templateId === incident.shooter),
  ).length;
  for (let index = 0; index < counts.mutants - existing; index += 1) {
    const cell = spread(lurks, mutantDistance, huntedRooms);
    if (cell === undefined) {
      break;
    }
    remember(cell, mutantDistance, huntedRooms);
    const id = nextId++;
    const templateId = index % 5 === 4 ? incident.shooter : incident.intruder.id;
    const entity: Entity = { id, templateId, position: point(cell), actor: { nextActAt: 0 } };
    initializeInventory(content, entity, () => nextId++);
    const gun = entity.inventory?.items.find(
      ({ templateId }) => content.items?.[templateId]?.kind === "ranged",
    );
    if (gun) {
      entity.equipment = { hand: gun.id };
    }
    survivors.push({ entity, cost: incident.intruder.cost });
  }

  const raiders = content.traces?.incident?.raiders;
  if (history && shift && content.traces && raiders) {
    const visits = raiderVisits(
      plan.traces!.seed,
      history.start,
      content.calendar?.year ?? 2148,
      [...new Set(history.events.map(({ level }) => level))],
      raiders.names,
    );
    const raiderRooms = new Set<number>();
    const available = worldCellsForRaids();
    for (const visit of visits.filter(({ level }) => level === location.id)) {
      for (const [index, member] of visit.members.entries()) {
        if (member.outcome === "escaped") {
          continue;
        }
        const cell = spread(available, corpseDistance, raiderRooms);
        if (cell === undefined) {
          break;
        }
        remember(cell, corpseDistance, raiderRooms);
        const id = nextId++;
        const pda = {
          id: nextId++,
          count: 1,
          templateId: content.traces.materials.papers.device,
          readable: raiderPda(visit, index),
        };
        if (member.outcome === "turned") {
          survivors.push({
            entity: {
              id,
              templateId: incident.intruder.id,
              position: point(cell),
              actor: { nextActAt: 0 },
              inventory: { items: [pda] },
            },
            cost: incident.intruder.cost,
          });
        } else {
          const templateId = raiders.remains;
          corpses.push({ templateId, position: point(cell), skeleton: skeleton(visit.date) });
          arena.entities[id] = {
            id,
            templateId,
            position: point(cell),
            object: shift.remains,
            container: true,
            inventory: { items: [pda] },
          };
        }
      }
    }
  }
  function worldCellsForRaids() {
    const taken = new Set(
      Object.values(location.entities).flatMap(({ position }) => (position ? [at(position)] : [])),
    );
    return interiors.filter(
      (cell) =>
        escape[cell] !== UNREACHABLE &&
        !taken.has(cell) &&
        ![
          "washroom",
          "washroomMen",
          "washroomWomen",
          "washroomStall",
          "staffLockers",
          "serviceLockerRoom",
        ].includes(room(cell)?.role ?? ""),
    );
  }

  const first = fronts[0];
  return {
    arena,
    doorStates,
    survivors,
    corpses,
    breaches: fronts.map(({ door, room }) => ({ cell: door, room: room.id })),
    role: first?.room.role,
    report: first && cells.find((cell) => !used.has(cell) && first.distance[cell]! <= 3),
    timeline: undefined,
    routes: narrative?.routes,
  };
}
