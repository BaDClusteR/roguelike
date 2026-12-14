import type { BodyCommand, TurnCommand } from "../../commands/command";
import { freshStatistics } from "../../state/statistics";
import type { ActionObserver, ActionVisual } from "../../commands/blast";
import { detonate } from "../../commands/blast";
import { executeTurn } from "../../commands/turn";
import type { Direction, Point } from "../../core/geometry";
import { chebyshevDistance, DIRECTIONS, step } from "../../core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../../core/grid";
import type { RngState } from "../../core/rng";
import { Rng } from "../../core/rng";
import { TICKS_PER_SECOND } from "../../core/time";
import type { TemplateId } from "../../core/ids";
import { ammoAvailable, heldGun, initializeInventory } from "../../rules/items";
import { lineOfFire } from "../../rules/line-of-fire";
import { distanceMap, findPath } from "../../rules/pathfinding";
import { doorAt, tileAt } from "../../rules/terrain";
import type { GameEvent } from "../../events/event";
import type { Corpse } from "../../state/blood";
import { initializeActor } from "../../state/actor";
import { SpatialIndex } from "../../state/spatial-index";
import type { Actor, GameView, LocationState } from "../../state/state";
import type { DeepReadonly } from "../../state/readonly";
import type { BlastProfile, ContentRegistry } from "../../templates";
import type { FacilityMap, FacilityPlan } from "../facility";
import type { StaffRef } from "../traces";
import type { Door } from "../world";
import { cardinalCells } from "./sections";
import type { SectionGraph } from "./sections";
import { containmentFlow, UNREACHABLE } from "./containment-flow";
import { containmentFronts } from "./containment-fronts";

export interface ContainmentIncident {
  readonly rooms: readonly string[];
  readonly technician: TemplateId;
  readonly guard: TemplateId;
  readonly crew: { readonly min: number; readonly max: number };
  readonly staffZones: readonly string[];
  readonly technicalZone: string;
  readonly guardPost: string;
  readonly patrols: number;
  readonly sentries: number;
  readonly intruder: { readonly id: TemplateId; readonly cost: number };
  readonly shooter: TemplateId;
  readonly influx: {
    readonly min: number;
    readonly max: number;
    readonly waveSize: number;
    readonly waveInterval: number;
    readonly armedEvery: number;
  };
  readonly scavenger: { readonly id: TemplateId; readonly cost: number };
  readonly report: string;
  readonly alarmBlast?: BlastProfile;
}

export type IncidentPhase = "shift" | "alarm" | "evacuation" | "aftermath";
export type IncidentSide = "staff" | "guard" | "intruder" | "scavenger";

export interface IncidentActor {
  readonly id: number;
  readonly cell: number;
  readonly template: TemplateId;
  readonly side: IncidentSide;
  readonly front: number;
  readonly staff?: StaffRef;
}

export interface IncidentFrame {
  readonly turn: number;
  readonly phase: IncidentPhase;
  readonly actors: readonly IncidentActor[];
  readonly bodies: readonly number[];
  readonly soot: readonly number[];
  readonly openDoors: readonly number[];
  readonly visuals: readonly IncidentAction[];
  readonly evacuated: number;
  readonly evacuatedAt: readonly number[];
  readonly activeFronts: readonly number[];
  readonly fallen: number;
  readonly wave: number;
  readonly waves: number;
  readonly spawnedIntruders: number;
}

interface IncidentAction {
  readonly visual: ActionVisual;
  readonly actors: readonly IncidentActor[];
  readonly bodies: readonly number[];
  readonly soot: readonly number[];
}

export interface IncidentTimeline {
  readonly breaches: readonly number[];
  readonly exits: readonly number[];
  readonly tiles: Uint16Array;
  readonly frames: readonly IncidentFrame[];
}

export interface IncidentSite {
  readonly entry: Point;
  readonly serviceExit?: Point;
  readonly map: FacilityMap;
  readonly graph: SectionGraph;
  readonly plan: FacilityPlan;
  readonly occupied: ReadonlySet<number>;
  readonly reserved: ReadonlySet<number>;
  readonly content: ContentRegistry;
  readonly location: LocationState;
}

const SHIFT_TURNS = 8;
const COMBAT_TURNS = 115;
const EVACUATION_TURNS = 105;
const AFTERMATH_TURNS = 160;
const ESCORT_RADIUS = 8;
const STAIR_APPROACH = 20;
const ROUTE_INTERVAL = 2;
const FRONT_DELAY = 4;
const ORDINARY_DOOR_CLOSE_CHANCE = 35;

export function protectedIncidentDoor(door: Door): boolean {
  return !!(door.locked || door.powered || door.gate || door.codeLock || door.access || door.tag);
}

export function simulateContainment(
  config: ContainmentIncident,
  { entry, serviceExit, map, graph, plan, occupied, reserved, content, location }: IncidentSite,
  random: RngState,
  record: boolean,
) {
  const { width } = location;
  const doors = location.doors ?? {};
  const at = (point: Point) => cellIndex(point, width);
  const point = (cell: number) => cellPoint(cell, width);
  const fixtures = new Set(
    Object.values(location.entities).flatMap(({ position, actor, object, terminal }) =>
      position &&
      (actor || terminal || (object && content.objects?.[object]?.pushStrength !== undefined))
        ? [at(position)]
        : [],
    ),
  );
  const passable = (index: number) => content.tiles[location.tiles[index]!]?.passable === true;
  const clear = (index: number) =>
    passable(index) && !occupied.has(index) && !reserved.has(index) && !doors[index];
  const open = Uint8Array.from(location.tiles, (_, cell) =>
    Number(!fixtures.has(cell) && (!!doors[cell] || passable(cell))),
  );
  const flow = containmentFlow(location);
  const distances = () => new Uint16Array(open.length).fill(UNREACHABLE);
  const rng = new Rng(random);
  const entryCell = at(entry);
  const entranceDistance = distances();
  flow([entryCell], open, entranceDistance);
  const fronts = containmentFronts(
    location,
    map,
    doors,
    open,
    entranceDistance,
    clear,
    config.rooms,
    flow,
    rng,
  );
  if (!fronts.length) {
    return;
  }
  const exits = [entryCell];
  const escapeRoutes = [entranceDistance];
  if (
    serviceExit &&
    at(serviceExit) !== entryCell &&
    entranceDistance[at(serviceExit)] !== UNREACHABLE
  ) {
    exits.push(at(serviceExit));
    const route = distances();
    flow([at(serviceExit)], open, route);
    escapeRoutes.push(route);
  }
  const frontExit = fronts.map(({ outside }) =>
    escapeRoutes[1] && escapeRoutes[1][outside]! < entranceDistance[outside]! ? 1 : 0,
  );
  if (
    exits.length === 2 &&
    frontExit.length > 1 &&
    frontExit.every((exit) => exit === frontExit[0])
  ) {
    const alternate = frontExit[0] === 0 ? 1 : 0;
    const offset = ({ outside }: (typeof fronts)[number]) =>
      escapeRoutes[alternate]![outside]! - escapeRoutes[1 - alternate]![outside]!;
    const closest = fronts.reduce(
      (best, front, index) => (offset(front) < offset(fronts[best]!) ? index : best),
      0,
    );
    frontExit[closest] = alternate;
  }
  const district = Uint8Array.from(location.tiles, (_, cell) => {
    let closest = 0;
    for (let front = 1; front < fronts.length; front += 1) {
      if (fronts[front]!.distance[cell]! < fronts[closest]!.distance[cell]!) {
        closest = front;
      }
    }
    return closest;
  });
  const breachRooms = new Set(fronts.flatMap(({ room }) => room.cells));
  const approaches = fronts.map(({ distance }, index) =>
    Array.from(distance.keys())
      .filter(
        (cell) =>
          district[cell] === index &&
          distance[cell]! <= 14 &&
          clear(cell) &&
          !breachRooms.has(cell),
      )
      .sort((a, b) => distance[a]! - distance[b]!),
  );
  const historicalDoors = structuredClone(doors);
  for (const door of Object.values(historicalDoors)) {
    delete door.locked;
    delete door.powered;
    delete door.gate;
  }
  const arena: LocationState = {
    id: location.id,
    width,
    height: location.height,
    tiles: location.tiles.slice(),
    doors: historicalDoors,
    explored: new Uint8Array(location.tiles.length),
    entities: {},
    ...(location.power && { power: { ...location.power } }),
  };
  const state: GameView = {
    core: {
      statistics: freshStatistics(),
      activeLocationId: arena.id,
      playerId: 0,
      nextId: 1,
      time: 0,
      rng: random,
      meta: { worldSeed: plan.levels[arena.id]!.seed },
      log: [],
    },
    location: arena,
  };
  const spatial = new SpatialIndex(arena);
  const sides: Record<number, IncidentSide> = {};
  const assignments: Record<number, number> = {};
  const activeFronts = new Set<number>();
  const posts: Record<number, Point> = {};
  const used = new Set<number>();
  const lastHitBy: Record<number, number> = {};
  const frames: IncidentFrame[] = [];
  const incoming = rng.int(config.influx.min, config.influx.max);
  const waves = Math.ceil(incoming / config.influx.waveSize);
  let spawnedIntruders = 0;
  let evacuated = 0;
  const evacuatedAt = exits.map(() => 0);
  let fallen = 0;
  let effects: IncidentAction[] = [];
  const cast = (scene: DeepReadonly<LocationState>): IncidentActor[] =>
    Object.values(scene.entities).flatMap(({ id, actor, position, staff, templateId }) =>
      actor && position && templateId
        ? [
            {
              id,
              cell: at(position),
              template: templateId,
              side: sides[id]!,
              front: assignments[id]!,
              ...(staff ? { staff } : {}),
            },
          ]
        : [],
    );
  const bodies = (scene: DeepReadonly<LocationState>) =>
    Object.values(scene.corpses ?? {}).map(({ position }) => at(position));
  const soot = (scene: DeepReadonly<LocationState>) => Object.keys(scene.soot ?? {}).map(Number);
  const visuals: ActionObserver | undefined = record
    ? (scene, visual) => {
        if (visual) {
          effects.push({ visual, actors: cast(scene), bodies: bodies(scene), soot: soot(scene) });
        }
      }
    : undefined;
  const originalTiles = record ? arena.tiles.slice() : undefined;

  function deploy(
    templateId: TemplateId,
    side: IncidentSide,
    cell: number,
    staff?: StaffRef,
    front = district[cell]!,
  ): number {
    const id = state.core.nextId++;
    const position = point(cell);
    const actor: Actor = {
      id,
      templateId,
      position,
      actor: { nextActAt: state.core.time },
      ...(staff ? { staff, invulnerable: true } : {}),
    };
    initializeActor(content, actor);
    initializeInventory(content, actor, () => state.core.nextId++);
    const weapon = actor.inventory?.items.find(
      ({ templateId: item }) => content.items?.[item]?.kind === "ranged",
    );
    if (weapon) {
      actor.equipment = { hand: weapon.id };
    }
    arena.entities[id] = actor;
    spatial.add(id, position);
    sides[id] = side;
    assignments[id] = front;
    posts[id] = position;
    used.add(cell);
    return id;
  }

  const camera = (turn: number, phase: IncidentPhase) => {
    if (!record) {
      return;
    }
    const openDoors = Object.entries(arena.doors ?? {}).flatMap(([cell, door]) =>
      door.open ? [Number(cell)] : [],
    );
    frames.push({
      turn,
      phase,
      actors: cast(arena),
      openDoors,
      evacuated,
      evacuatedAt: evacuatedAt.slice(),
      activeFronts: [...activeFronts],
      fallen,
      wave: Math.ceil(spawnedIntruders / config.influx.waveSize),
      waves,
      spawnedIntruders,
      visuals: effects,
      bodies: bodies(arena),
      soot: soot(arena),
    });
    effects = [];
  };

  const station = graph.sections.find(({ role }) => role === config.guardPost);
  const vacant = (cell: number) => clear(cell) && !used.has(cell) && !breachRooms.has(cell);
  const placement = (cell: number) => vacant(cell) && entranceDistance[cell] !== UNREACHABLE;
  const sentries = rng
    .shuffle(station?.cells.map(at).filter(placement) ?? [])
    .slice(0, config.sentries);
  const corridors = rng.shuffle(
    graph.sections
      .filter(({ kind }) => kind !== "room")
      .flatMap(({ cells }) => cells.map(at).filter(placement)),
  );
  const patrolCount = config.patrols + config.sentries - sentries.length;
  const patrols: number[] = [];
  for (const [index, { distance }] of fronts.entries()) {
    const patrol =
      corridors.find(
        (cell) => district[cell] === index && distance[cell]! >= 6 && distance[cell]! <= 16,
      ) ?? corridors.find((cell) => district[cell] === index);
    if (patrol !== undefined && patrols.length < patrolCount) {
      patrols.push(patrol);
    }
  }
  const stairPosts = new Map<number, number>();
  for (const [exit, route] of escapeRoutes.entries()) {
    const patrol = corridors.find(
      (cell) => !patrols.includes(cell) && route[cell]! >= 5 && route[cell]! <= 14,
    );
    if (patrol !== undefined && patrols.length < patrolCount) {
      patrols.push(patrol);
      stairPosts.set(patrol, exit);
    }
  }
  for (const cell of corridors) {
    if (patrols.length === patrolCount) {
      break;
    }
    if (patrols.every((other) => chebyshevDistance(point(cell), point(other)) >= 8)) {
      patrols.push(cell);
    }
  }
  if (patrols.length < patrolCount) {
    patrols.push(
      ...corridors.filter((cell) => !patrols.includes(cell)).slice(0, patrolCount - patrols.length),
    );
  }
  const escort = new Set<number>();
  const stairGuards = new Map<number, number>();
  const staffing = fronts.map(() => 0);
  for (const cell of patrols) {
    const front = district[cell]!;
    const id = deploy(config.guard, "guard", cell);
    const exit = stairPosts.get(cell);
    if (exit !== undefined) {
      stairGuards.set(id, exit);
    }
    if (staffing[front] === 0) {
      escort.add(id);
    }
    staffing[front]! += 1;
  }
  for (const cell of sentries) {
    const score = (index: number) => fronts[index]!.distance[cell]! + staffing[index]! * 20;
    const front = fronts.reduce(
      (best, _, index) => (score(index) < score(best) ? index : best),
      district[cell]!,
    );
    const id = deploy(config.guard, "guard", cell, undefined, front);
    if (staffing[front] === 0) {
      escort.add(id);
    }
    staffing[front]! += 1;
  }
  const named = plan.traces?.staff.find(
    ({ work, fate }) => work.level === arena.id && fate === "left",
  );
  const crewSize = rng.int(config.crew.min, config.crew.max);
  const technical = Math.max(1, Math.floor(crewSize / 10));
  const crew: number[] = [];
  function placeCrew(
    rooms: readonly FacilityMap["rooms"][number][],
    count: number,
    available = placement,
  ): number {
    if (count === 0) {
      return 0;
    }
    const desks = rng
      .shuffle(rooms)
      .map(({ cells }) => rng.shuffle(cells.filter(available)))
      .filter(({ length }) => length > 0);
    const nearestFront = (desks: number[]) => {
      const cell = desks[0]!;
      return fronts[district[cell]!]!.distance[cell]!;
    };
    desks.sort((a, b) => nearestFront(a) - nearestFront(b));
    const byFront = fronts.map((_, index) => desks.filter(([cell]) => district[cell!] === index));
    const localDesks = [0, 1].flatMap((rank) =>
      byFront.flatMap((local) => local.slice(rank, rank + 1)),
    );
    const order = [...localDesks, ...desks.filter((desk) => !localDesks.includes(desk))];
    for (let offset = 0; count > 0; offset += 3) {
      let found = false;
      for (const desk of order) {
        for (const cell of desk.slice(offset, offset + Math.min(3, count))) {
          crew.push(cell);
          used.add(cell);
          count -= 1;
          found = true;
        }
        if (count === 0) {
          break;
        }
      }
      if (!found) {
        break;
      }
    }
    return count;
  }
  const workplaces = map.rooms.filter(({ id }) => graph.sections[id]?.kind === "room");
  function postCrew(zone: string, count: number): void {
    const rooms = workplaces.filter((room) => room.zone === zone);
    let remaining = count;
    for (const route of escapeRoutes) {
      const posting = Math.min(2, remaining);
      remaining -=
        posting -
        placeCrew(
          rooms,
          posting,
          (cell) => placement(cell) && route[cell]! >= 6 && route[cell]! <= STAIR_APPROACH,
        );
    }
    const unplaced = placeCrew(rooms, remaining);
    // A crew can start its shift behind a security door closed to the evacuation route.
    placeCrew(rooms, unplaced, vacant);
  }
  postCrew(config.technicalZone, technical);
  for (const [index, zone] of config.staffZones.entries()) {
    postCrew(zone, Math.ceil((crewSize - technical - index) / config.staffZones.length));
  }
  placeCrew(workplaces, crewSize - crew.length);
  for (const cell of corridors) {
    if (crew.length === crewSize) {
      break;
    }
    if (placement(cell)) {
      crew.push(cell);
      used.add(cell);
    }
  }
  const cameo = crew.findIndex((cell) => map.rooms[graph.byCell[cell]!]?.id === named?.work.room);
  for (const [index, cell] of crew.entries()) {
    deploy(
      config.technician,
      "staff",
      cell,
      named && index === Math.max(0, cameo) ? { facility: plan.id, id: named.id } : undefined,
    );
  }

  function go(actor: Actor, dir: Direction): TurnCommand {
    const target = step(actor.position!, dir);
    return doorAt(arena, target)?.open === false
      ? { type: "openDoor", actor: actor.id, target }
      : { type: "move", actor: actor.id, direction: dir };
  }

  function canStep(actor: Actor, position: Point): boolean {
    const cell = at(position);
    const side = sides[actor.id];
    return (
      isInBounds(arena, position) &&
      (side !== "intruder" || !reserved.has(cell)) &&
      spatial.actorAt(position) === undefined &&
      !!(side === "intruder" && actor.templateId !== config.shooter ? mutantOpen[cell] : open[cell])
    );
  }

  function wander(actor: Actor, center: Point, radius: number): BodyCommand {
    const options = DIRECTIONS.filter((dir) => {
      const target = step(actor.position!, dir);
      return (
        canStep(actor, target) &&
        !!tileAt(content, arena, target)?.passable &&
        chebyshevDistance(center, target) <= radius
      );
    });
    return options.length > 0
      ? { type: "move", actor: actor.id, direction: new Rng(state.core.rng).pick(options) }
      : { type: "wait", actor: actor.id };
  }

  const mutantOpen = open.slice();
  for (const cell of reserved) {
    mutantOpen[cell] = 0;
  }
  const portals = Object.keys(doors).map(Number);
  const teams = fronts.map(() => ({ guards: distances(), staff: distances() }));
  const intruderDistance = distances();
  const crewDistance = distances();
  const armedDistance = distances();
  const localCrew = distances();
  const localArmed = distances();
  let humans: Actor[] = [];
  let intruders: Actor[] = [];

  function advance(
    actor: Actor,
    distance: Uint16Array,
    allowed: (cell: number) => boolean = () => true,
  ): TurnCommand | undefined {
    const from = actor.position!;
    let best = distance[at(from)]!;
    let direction: Direction | undefined;
    for (const dir of DIRECTIONS) {
      const target = step(from, dir);
      const cell = at(target);
      const cost = distance[cell];
      if (cost !== undefined && cost < best && canStep(actor, target) && allowed(cell)) {
        best = cost;
        direction = dir;
      }
    }
    return direction === undefined ? undefined : go(actor, direction);
  }

  function flee(actor: Actor, phase: IncidentPhase): TurnCommand {
    const here = actor.position!;
    const front = assignments[actor.id]!;
    const cell = at(here);
    const localExit = escapeRoutes.find((route) => route[cell]! <= STAIR_APPROACH);
    const exitDistance = localExit ?? escapeRoutes[frontExit[front]!]!;
    const guardDistance = teams[front]!.guards;
    const support = guardDistance[cell]!;
    if (
      localExit ||
      support === UNREACHABLE ||
      intruderDistance[cell]! <= 4 ||
      phase === "evacuation"
    ) {
      return (
        advance(actor, exitDistance, (next) => intruderDistance[next]! > 1) ??
        advance(actor, exitDistance) ??
        wander(actor, here, 1)
      );
    }
    if (support > ESCORT_RADIUS) {
      return (
        advance(actor, exitDistance, (cell) => guardDistance[cell]! < support) ??
        advance(actor, guardDistance) ??
        wander(actor, here, 1)
      );
    }
    return (
      advance(actor, exitDistance, (cell) => guardDistance[cell]! <= ESCORT_RADIUS) ?? {
        type: "wait",
        actor: actor.id,
      }
    );
  }

  function decide(actor: Actor, phase: IncidentPhase): TurnCommand {
    const from = actor.position!;
    const side = sides[actor.id]!;
    const front = assignments[actor.id]!;
    if (phase === "shift") {
      const post = posts[actor.id]!;
      return side === "guard" && sentries.includes(at(post))
        ? { type: "wait", actor: actor.id }
        : wander(actor, post, side === "guard" ? 4 : 2);
    }
    if (side === "staff") {
      const nearExit = escapeRoutes.some((route) => route[at(from)]! <= STAIR_APPROACH);
      return phase === "alarm" && !activeFronts.has(front) && !nearExit
        ? wander(actor, posts[actor.id]!, 2)
        : flee(actor, phase);
    }
    if (phase === "aftermath") {
      return wander(actor, posts[actor.id]!, 22);
    }
    const attacker = lastHitBy[actor.id];
    const visible = (target: Actor) => {
      const { impact } = lineOfFire(
        content,
        arena,
        (position) => spatial.actorAt(position),
        from,
        target.position!,
      );
      return impact.kind === "actor" && impact.target === target.id;
    };
    const gun = heldGun(content, actor);
    const range = gun?.template.weapon.range ?? 1;
    const targets: { target: Actor; priority: number; distance: number }[] = [];
    for (const target of side === "guard" ? intruders : humans) {
      if (arena.entities[target.id]) {
        const distance = chebyshevDistance(from, target.position!);
        if (distance <= range) {
          targets.push({ target, distance, priority: target.id === attacker ? -1 : distance });
        }
      }
    }
    targets.sort((a, b) => a.priority - b.priority);
    if (gun) {
      if (gun.item.loaded) {
        const seen = targets.find(({ target }) => visible(target));
        if (seen) {
          return { type: "fire", actor: actor.id, target: seen.target.id };
        }
      } else if (ammoAvailable(actor, gun.template.weapon.ammo) > 0) {
        return { type: "reload", actor: actor.id };
      } else {
        const blade = actor.inventory?.items.find(
          ({ templateId }) => content.items?.[templateId]?.kind === "melee",
        );
        if (blade) {
          return { type: "equip", actor: actor.id, item: blade.id, slot: "hand" };
        }
      }
    }
    const adjacent = targets.find(({ distance }) => distance === 1)?.target;
    if (adjacent) {
      return { type: "attack", actor: actor.id, target: adjacent.id };
    }
    if (side === "guard") {
      const stair = stairGuards.get(actor.id);
      const exitDistance = escapeRoutes[stair ?? frontExit[front]!]!;
      if (phase === "evacuation") {
        return advance(actor, exitDistance) ?? wander(actor, from, 1);
      }
      if (stair !== undefined) {
        return wander(actor, posts[actor.id]!, 2);
      }
      if (!activeFronts.has(front)) {
        return { type: "wait", actor: actor.id };
      }
      const staffDistance = teams[front]!.staff;
      const escorted = staffDistance[at(from)]!;
      if (escort.has(actor.id) && escorted !== UNREACHABLE) {
        return (
          (escorted > 4
            ? advance(actor, staffDistance)
            : advance(actor, exitDistance, (cell) => staffDistance[cell]! <= 4)) ?? {
            type: "wait",
            actor: actor.id,
          }
        );
      }
      const rally = intruderDistance[at(from)]! <= 8 ? intruderDistance : fronts[front]!.distance;
      return advance(actor, rally) ?? advance(actor, intruderDistance) ?? wander(actor, from, 1);
    }
    const threat = attacker === undefined ? undefined : arena.entities[attacker]?.position;
    if (threat && chebyshevDistance(from, threat) <= 10) {
      const direction = findPath(
        arena,
        from,
        threat,
        (position) => at(position) === at(threat) || canStep(actor, position),
        40,
      )?.[0];
      if (direction) {
        return go(actor, direction);
      }
    }
    const armed = actor.templateId === config.shooter;
    const local = armed ? localArmed : localCrew;
    const all = armed ? armedDistance : crewDistance;
    return (
      advance(actor, local, (cell) => district[cell] === district[at(from)]) ??
      advance(actor, all) ??
      wander(actor, from, 1)
    );
  }

  const crewAlive = () =>
    Object.values(arena.entities).filter(
      (entity): entity is Actor =>
        !!entity.actor && sides[entity.id] !== "intruder" && sides[entity.id] !== "scavenger",
    );
  const waveSlots = fronts.map(({ room }, index) => [
    ...room.cells.filter(clear),
    ...approaches[index]!,
  ]);
  function reinforce(elapsed: number): void {
    if (spawnedIntruders === incoming) {
      return;
    }
    const wave = Math.floor(spawnedIntruders / config.influx.waveSize);
    const front = wave % fronts.length;
    const arrival =
      Math.floor(wave / fronts.length) * config.influx.waveInterval * fronts.length +
      front * FRONT_DELAY;
    if (elapsed < arrival) {
      return;
    }
    const { door } = fronts[front]!;
    if (!activeFronts.has(front)) {
      activeFronts.add(front);
      const portal = historicalDoors[door]!;
      portal.open = true;
      arena.tiles[door] = portal.openTile;
      if (config.alarmBlast) {
        observe(
          detonate(
            state,
            content,
            spatial,
            { id: 0 },
            point(door),
            config.alarmBlast,
            new Rng(state.core.rng),
            visuals,
          ),
        );
      }
    }
    const arrivals = Math.min(incoming, (wave + 1) * config.influx.waveSize);
    for (const cell of waveSlots[front]!) {
      if (spawnedIntruders >= arrivals) {
        break;
      }
      if (!spatial.actorAt(point(cell))) {
        const template =
          (spawnedIntruders + 1) % config.influx.armedEvery === 0
            ? config.shooter
            : config.intruder.id;
        deploy(template, "intruder", cell, undefined, front);
        spawnedIntruders += 1;
      }
    }
  }

  function observe(events: readonly GameEvent[]): void {
    for (const event of events) {
      if (event.type === "damageTaken" && event.amount > 0 && event.attacker.id !== 0) {
        lastHitBy[event.target.id] = event.attacker.id;
      }
      if (event.type === "actorDied" && sides[event.actor] !== "intruder") {
        fallen += 1;
      }
    }
  }

  const byTurn = (a: Actor, b: Actor) => a.actor.nextActAt - b.actor.nextActAt || a.id - b.id;
  function updateRoutes(phase: IncidentPhase): void {
    if (phase === "alarm") {
      for (const [front, { guards, staff }] of teams.entries()) {
        const local = humans.filter(({ id }) => assignments[id] === front);
        const cells = (side: IncidentSide) =>
          local.filter(({ id }) => sides[id] === side).map(({ position }) => at(position!));
        flow(cells("guard"), open, guards, ESCORT_RADIUS * 2);
        flow(cells("staff"), open, staff, ESCORT_RADIUS * 2);
      }
    }
    flow(
      intruders.map(({ position }) => at(position!)),
      open,
      intruderDistance,
      18,
    );
    if (intruders.length) {
      const crewCells = humans.map(({ position }) => at(position!));
      flow(crewCells, mutantOpen, crewDistance);
      flow(crewCells, mutantOpen, localCrew, 28, district);
      if (intruders.some(({ templateId }) => templateId === config.shooter)) {
        flow(crewCells, open, armedDistance);
        flow(crewCells, open, localArmed, 28, district);
      }
    }
  }

  let turn = 0;
  function run(phase: IncidentPhase, count: number): void {
    for (let elapsed = 0; elapsed < count; elapsed += 1) {
      if (phase === "alarm" && spawnedIntruders < incoming) {
        reinforce(elapsed);
      }
      const actors = Object.values(arena.entities).filter(
        (entity): entity is Actor => !!entity.actor,
      );
      if (phase === "alarm" || phase === "evacuation") {
        humans = actors.filter(({ id }) => sides[id] === "staff" || sides[id] === "guard");
        intruders = actors.filter(({ id }) => sides[id] === "intruder");
        if (
          (phase === "evacuation" && !humans.length) ||
          (phase === "alarm" &&
            spawnedIntruders === incoming &&
            (!humans.length || !intruders.length))
        ) {
          break;
        }
        for (const cell of portals) {
          mutantOpen[cell] = Number(arena.doors![cell]?.open === true && !reserved.has(cell));
        }
        if (elapsed % ROUTE_INTERVAL === 0) {
          updateRoutes(phase);
        }
      }
      const until = (turn + 1) * TICKS_PER_SECOND;
      const ready = actors.filter(({ actor }) => actor.nextActAt < until).sort(byTurn);
      while (ready.length) {
        const actor = ready.shift()!;
        if (!arena.entities[actor.id]) {
          continue;
        }
        state.core.time = actor.actor.nextActAt;
        const side = sides[actor.id]!;
        const exit = exits.indexOf(at(actor.position!));
        if (phase !== "shift" && (side === "staff" || side === "guard") && exit >= 0) {
          spatial.remove(actor.position!);
          delete arena.entities[actor.id];
          evacuated += 1;
          evacuatedAt[exit]! += 1;
          continue;
        }
        const action = decide(actor, phase);
        const result = executeTurn(
          state,
          content,
          spatial,
          actor,
          action,
          undefined,
          undefined,
          visuals,
        );
        if (!result.ok) {
          executeTurn(state, content, spatial, actor, { type: "wait", actor: actor.id });
        } else {
          observe(result.events);
        }
        if (arena.entities[actor.id] && actor.actor.nextActAt < until) {
          const later = ready.findIndex((other) => byTurn(actor, other) < 0);
          ready.splice(later === -1 ? ready.length : later, 0, actor);
        }
      }
      turn += 1;
      state.core.time = until;
      camera(turn, phase);
    }
  }

  camera(turn, "shift");
  run("shift", SHIFT_TURNS);
  reinforce(0);
  camera(turn, "alarm");
  run("alarm", COMBAT_TURNS);
  camera(turn, "evacuation");
  run("evacuation", EVACUATION_TURNS);
  // Anyone who is cut off disappears into the service level during the final evacuation.
  for (const actor of crewAlive()) {
    spatial.remove(actor.position!);
    delete arena.entities[actor.id];
    evacuated += 1;
  }
  for (const actor of intruders) {
    if (arena.entities[actor.id]) {
      posts[actor.id] = actor.position!;
    }
  }
  camera(turn, "aftermath");
  run("aftermath", AFTERMATH_TURNS);
  const rats = Object.values(arena.corpses ?? {}).flatMap(({ position }) =>
    cardinalCells(arena, at(position)).filter(
      (cell) => clear(cell) && !spatial.actorAt(point(cell)),
    ),
  );
  if (rats.length && new Rng(state.core.rng).chance(65)) {
    deploy(config.scavenger.id, "scavenger", new Rng(state.core.rng).pick(rats));
    camera(turn, "aftermath");
  }
  const aftermathRng = new Rng(state.core.rng);
  const doorStates: Record<number, boolean> = {};
  for (const [cell, door] of Object.entries(doors)) {
    doorStates[Number(cell)] = protectedIncidentDoor(door)
      ? door.open
      : historicalDoors[Number(cell)]!.open &&
        (door.open || !aftermathRng.chance(ORDINARY_DOOR_CLOSE_CHANCE));
  }
  for (const { id, actor, position } of Object.values(arena.entities)) {
    if (!actor || !position || doorStates[at(position)] !== false) {
      continue;
    }
    const reachable = distanceMap(location, position, (next) => !!open[at(next)], open.length);
    const landing = [...reachable.keys()].find(
      (cell) => doorStates[cell] !== false && !reserved.has(cell) && !spatial.actorAt(point(cell)),
    );
    if (landing !== undefined) {
      spatial.move(id, position, point(landing));
      arena.entities[id]!.position = point(landing);
    }
  }
  const survivors = Object.values(arena.entities).flatMap((entity) =>
    entity.actor && (sides[entity.id] === "intruder" || sides[entity.id] === "scavenger")
      ? [
          {
            entity,
            cost: sides[entity.id] === "intruder" ? config.intruder.cost : config.scavenger.cost,
          },
        ]
      : [],
  );
  const corpses: Corpse[] = Object.values(arena.corpses ?? {}).map(
    ({ position, templateId, charred }) => ({
      position,
      templateId,
      ...(charred ? { charred } : {}),
    }),
  );

  return {
    breaches: fronts.map(({ door, room }) => ({ cell: door, room: room.id })),
    role: fronts[0]!.room.role,
    arena,
    doorStates,
    survivors,
    corpses,
    report: approaches[0]!.find((cell) => !spatial.actorAt(point(cell))),
    timeline: originalTiles
      ? ({
          breaches: fronts.map(({ door }) => door),
          exits,
          tiles: originalTiles,
          frames,
        } satisfies IncidentTimeline)
      : undefined,
  };
}
