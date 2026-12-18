import type { KeypadLook } from "../../security/types";
import { pdaDevice } from "../traces";
import { RETURN_VISIT } from "./route";
import { placeBadgeLocks } from "./badge-locks";
import { dungeonRoute } from "./dungeon-route";
import { placeTraces } from "./place-traces";
import { furnishSurveillance } from "./surveillance-site";
import { chebyshevDistance } from "../../core/geometry";
import { cellIndex, cellPoint } from "../../core/grid";
import type { TemplateId } from "../../core/ids";
import { createRngState, deriveSeed } from "../../core/rng";
import { Rng } from "../../core/rng";
import type { ObjectId } from "../../script/types";
import type { ItemInstance, ItemTemplateId } from "../../state/items";
import type { LocationState } from "../../state/state";
import type { TerminalId } from "../../terminal/types";
import type { GeneratorParams, LocationDefinition } from "../world";
import { furnishFacility } from "./room-content";
import type { FacilityGeneration } from "./room-content";
import type { RoomTemplate } from "./facility";
import { generateFacility } from "./facility";
import { generateFacilityBsp, usesLaboratoryBsp } from "./facility-bsp";
import type { LaboratoryTerrain } from "./facility-bsp";
import { generateFacilityRoomMazes } from "./facility-room-mazes";
import { generateMazeLayout, mazeDoors } from "./maze";
import { cardinalCells, reachableCells, sectionGraph } from "./sections";
import { simulateContainment } from "./containment";
import type { ContainmentIncident } from "./containment";
import { generateContainmentAftermath } from "./containment-aftermath";
import type { ContainmentAftermath } from "./containment-aftermath";
import type { FacilityZone } from "../facility";

interface Spawn {
  readonly weight: number;
  readonly cost: number;
  readonly minDepth?: number;
  readonly roles?: readonly string[];
  readonly zones?: readonly string[];
}

export interface GenerationTheme {
  /** The housing of the code locks in such places. */
  readonly keypad?: KeypadLook;
  readonly rooms?: readonly RoomTemplate[];
  readonly roomRoleCaps?: Readonly<Record<string, number>>;
  readonly entryRoom?: RoomTemplate;
  readonly laboratoryTerrain?: LaboratoryTerrain;
  readonly laboratoryLayout?: "roomMazes";
  readonly laboratorySize?: { readonly min: number; readonly max: number };
  readonly facilityZones?: Readonly<Partial<Record<number, readonly FacilityZone[]>>>;
  readonly laboratoryAmenities?: {
    readonly compactRole: string;
    readonly staffRoom: string;
    readonly lockerTile: number;
    readonly storageRole: string;
    readonly crate: ObjectId;
    readonly locker?: ObjectId;
    readonly unusedLocker?: ObjectId;
    readonly toilets?: {
      readonly men: string;
      readonly women: string;
      readonly stall: string;
      readonly fixture: ObjectId;
      readonly generic: string;
    };
    readonly terminalRoles?: readonly string[];
    readonly lightSwitch?: ObjectId;
    readonly diningRole?: string;
    readonly shift?: {
      readonly technicianJobs: readonly string[];
      readonly guardJobs: readonly string[];
      readonly guardRoom: string;
      readonly keepsakes: readonly ItemTemplateId[];
      readonly remains: ObjectId;
      readonly support?: {
        readonly room: string;
        readonly zone: string;
        readonly researchZone: string;
        readonly jobs: readonly string[];
      };
      readonly mutantPercent?: number;
      readonly narrative?: true;
      readonly outbreakOrigin?: true;
      readonly security?: {
        readonly journal: TerminalId;
        readonly monitor: TerminalId;
        readonly camera: ObjectId;
        readonly doorCircuit: string;
        readonly lockerLoot: readonly {
          readonly item: ItemTemplateId;
          readonly chance: number;
          readonly count?: number;
        }[];
      };
    };
  };
  readonly containment?: ContainmentIncident;
  readonly containmentAftermath?: ContainmentAftermath;
  readonly creatures: readonly (Spawn & { readonly id: TemplateId; readonly guard?: true })[];
  readonly boss?: { readonly id: TemplateId; readonly cost: number; readonly minDepth: number };
  readonly loot: readonly (Spawn & {
    readonly id: ItemTemplateId;
    readonly count: number;
    readonly ammo?: true;
    readonly reserved?: true;
  })[];
  readonly danger: { readonly base: number; readonly perFloor: number };
  readonly supplies: number;
  readonly ammo: number;
  readonly badgeLocks?: {
    readonly roles: readonly string[];
    readonly bonus: number;
    readonly rewards: readonly ItemTemplateId[];
  };
  readonly lootRoles?: readonly string[];
  readonly barrel?: ObjectId;
  readonly lever?: { readonly id: ObjectId; readonly doorTag: string };
  readonly terminal?: readonly TerminalId[];
  readonly cache?: { readonly wall: number; readonly item: ItemTemplateId };
}

type DungeonSource = Extract<GeneratorParams, { kind: "maze" | "facility" }>;
export type DungeonDefinition = LocationDefinition & { readonly source: DungeonSource };

export function isDungeonDefinition(
  definition: LocationDefinition,
): definition is DungeonDefinition {
  return definition.source.kind === "maze" || definition.source.kind === "facility";
}

function terminalByWall(
  source: Extract<GeneratorParams, { kind: "facility" }>,
  tiles: Uint16Array,
  rooms: Int32Array,
  marker: { room: number; cell: number },
  reserved: ReadonlySet<number>,
  occupied: ReadonlySet<number>,
): number | undefined {
  const candidates = [...rooms.keys()].filter((cell) => {
    if (
      rooms[cell] !== marker.room ||
      tiles[cell] !== source.floor ||
      reserved.has(cell) ||
      occupied.has(cell)
    ) {
      return false;
    }
    const adjacent = cardinalCells(source, cell);
    return (
      adjacent.some((next) => tiles[next] === source.wall) &&
      adjacent.every((next) => tiles[next] !== source.door?.closedTile)
    );
  });
  return candidates.sort(
    (a, b) =>
      chebyshevDistance(cellPoint(a, source.width), cellPoint(marker.cell, source.width)) -
      chebyshevDistance(cellPoint(b, source.width), cellPoint(marker.cell, source.width)),
  )[0];
}

export function generateDungeon(
  definition: DungeonDefinition,
  theme: GenerationTheme,
  rng: Rng,
  furnishing?: FacilityGeneration,
  recordContainment = false,
) {
  const required = furnishing?.plan.traces?.scenes[definition.id]?.length ?? 0;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const generated = generateDungeonAttempt(
      definition,
      theme,
      rng,
      furnishing,
      attempt === 3,
      recordContainment,
    );
    if ((generated.sceneRooms?.length ?? 0) === required || attempt === 3) {
      return generated;
    }
  }
  throw new Error("Could not generate dungeon.");
}

function generateDungeonAttempt(
  definition: DungeonDefinition,
  theme: GenerationTheme,
  rng: Rng,
  furnishing: FacilityGeneration | undefined,
  lastAttempt: boolean,
  recordContainment: boolean,
) {
  const { source, entry, exits } = definition;
  const { width, floor, depth } = source;
  const anchors = [entry, ...exits.map(({ position }) => position)];
  const reserved = new Set(anchors.map((point) => cellIndex(point, width)));
  const extendedLab = source.kind === "facility" && usesLaboratoryBsp(source);
  const rockBorder = theme.laboratoryTerrain?.rockBorder ?? 0;
  const entryRoom =
    extendedLab && (depth === 1 || theme.laboratoryAmenities?.shift?.security)
      ? theme.entryRoom
      : undefined;
  const layout =
    source.kind === "facility"
      ? extendedLab
        ? theme.laboratoryLayout === "roomMazes" && theme.laboratoryTerrain
          ? generateFacilityRoomMazes(
              source,
              anchors,
              theme.rooms ?? [],
              entryRoom,
              rng,
              theme.laboratoryTerrain,
              theme.laboratoryAmenities?.compactRole,
              theme.laboratoryAmenities?.toilets,
            )
          : generateFacilityBsp(
              source,
              anchors,
              theme.rooms ?? [],
              entryRoom,
              rng,
              theme.laboratoryTerrain,
            )
        : generateFacility(source, anchors, theme.rooms ?? [], rng, !!furnishing)
      : (() => {
          const maze = generateMazeLayout(source, anchors, rng);
          return {
            ...maze,
            doors: mazeDoors(source, maze.tiles, maze.rooms, anchors),
            roles: [],
            markers: [],
          };
        })();
  const { tiles, rooms, doors, markers, roles } = layout;
  const entities: LocationState["entities"] = {};
  const occupied = new Set(reserved);
  let nextId = 1;
  const spawn = (
    cell: number,
    entity: Omit<LocationState["entities"][number], "id" | "position">,
  ) => {
    const id = nextId++;
    entities[id] = { ...entity, id, position: cellPoint(cell, width) };
    occupied.add(cell);
  };
  const item = (cell: number, templateId: ItemTemplateId, count: number) => {
    spawn(cell, { item: { id: nextId, templateId, count } });
  };
  const open = (cell: number) =>
    tiles[cell] === floor ||
    tiles[cell] === source.lamp ||
    tiles[cell] === theme.cache?.wall ||
    furnishing?.content.tiles[tiles[cell]!]?.passable === true ||
    doors[cell] !== undefined;
  const locks: { door: number; control: number }[] = [];
  const wetRooms = theme.laboratoryAmenities?.toilets;
  const sanitary = new Set(wetRooms ? [wetRooms.men, wetRooms.women, wetRooms.stall] : []);

  if (source.kind === "facility") {
    const portals = rng
      .shuffle(Object.keys(doors).map(Number))
      .filter((cell) => cardinalCells(source, cell).some((next) => rooms[next]! >= 0));
    const cellsInRoom = (portal: number) => {
      const room = cardinalCells(source, portal)
        .map((cell) => rooms[cell]!)
        .find((id) => id >= 0);
      return markers.filter(({ room: id, marker }) => room === id && marker === "T");
    };
    const available = [...portals];
    const controls = available.filter((cell) => cellsInRoom(cell).length > 0).slice(0, 2);
    const lockable = available.filter(
      (cell) =>
        !controls.includes(cell) &&
        (!theme.laboratoryAmenities ||
          cardinalCells(source, cell).every((next) => {
            const role = roles[rooms[next]!]!;
            return role !== theme.laboratoryAmenities!.compactRole && !sanitary.has(role);
          })) &&
        !(
          entryRoom &&
          cardinalCells(source, cell).some((next) => roles[rooms[next]!] === entryRoom.role)
        ),
    );
    const getControl = (portal: number | undefined) => {
      const marker = portal === undefined ? undefined : cellsInRoom(portal)[0];
      return (
        marker &&
        (theme.laboratoryAmenities
          ? terminalByWall(source, tiles, rooms, marker, reserved, occupied)
          : marker.cell)
      );
    };
    const keypad = getControl(controls[0]);
    if (source.code && keypad !== undefined && lockable[0] !== undefined) {
      const door = lockable[0];
      doors[door] = {
        ...doors[door]!,
        locked: true,
        codeLock: { codeKey: source.code.key, length: 4 },
      };
      spawn(keypad, { terminal: rng.pick(source.code.terminals) });
      locks.push({ door, control: keypad });
    }
    const lever = getControl(controls[1]);
    if (theme.lever && lever !== undefined && lockable[1] !== undefined) {
      const door = lockable[1];
      doors[door] = { ...doors[door]!, locked: true, tag: theme.lever.doorTag };
      spawn(lever, { object: theme.lever.id });
      locks.push({ door, control: lever });
    }
    for (const { cell, marker } of markers) {
      if (occupied.has(cell)) {
        continue;
      }
      if (marker === "L" && source.lamp !== undefined) {
        tiles[cell] = source.lamp;
        occupied.add(cell);
      } else if (marker === "B" && theme.barrel && !theme.laboratoryAmenities && rng.chance(45)) {
        spawn(cell, { object: theme.barrel });
      } else if (marker === "W" && wetRooms) {
        spawn(cell, { object: wetRooms.fixture });
      } else if (
        marker === "T" &&
        !theme.laboratoryAmenities?.terminalRoles &&
        theme.terminal?.length &&
        rng.chance(30)
      ) {
        const position = theme.laboratoryAmenities
          ? terminalByWall(source, tiles, rooms, { cell, room: rooms[cell]! }, reserved, occupied)
          : cell;
        if (position !== undefined) {
          spawn(position, { terminal: rng.pick(theme.terminal) });
        }
      }
    }
  }
  let supplies = theme.supplies;
  if (source.kind === "facility" && theme.cache && supplies > 0) {
    // A blind pocket off the service passage, reachable only after breaching its wall.
    const y = entry.y + 2;
    const legacyGate = cellIndex({ x: 3, y }, width);
    let cache: { gate: number; pocket: number } | undefined = extendedLab
      ? undefined
      : { gate: legacyGate, pocket: legacyGate + 1 };
    const suitable = ({ gate, pocket }: { gate: number; pocket: number }) =>
      !open(gate) && !open(pocket) && cardinalCells(source, pocket).every((cell) => !open(cell));
    if (extendedLab) {
      let closest = Infinity;
      for (let cell = 0; cell < tiles.length; cell += 1) {
        if (tiles[cell] !== floor || rooms[cell]! >= 0 || reserved.has(cell)) {
          continue;
        }
        const point = cellPoint(cell, width);
        const distance = Math.abs(point.x - entry.x) + Math.abs(point.y - entry.y);
        if (distance >= closest) {
          continue;
        }
        for (const gate of cardinalCells(source, cell)) {
          const middle = cellPoint(gate, width);
          const end = { x: 2 * middle.x - point.x, y: 2 * middle.y - point.y };
          const pocket = cellIndex(end, width);
          if (
            end.x > rockBorder &&
            end.y > rockBorder &&
            end.x < width - 1 - rockBorder &&
            end.y < source.height - 1 - rockBorder &&
            suitable({ gate, pocket }) &&
            cardinalCells(source, gate).filter(open).length === 1
          ) {
            closest = distance;
            cache = { gate, pocket };
            break;
          }
        }
      }
    }
    if (cache && suitable(cache)) {
      const { gate, pocket } = cache;
      tiles[gate] = theme.cache.wall;
      tiles[pocket] = floor;
      item(pocket, theme.cache.item, 1);
      supplies -= 1;
    }
  }
  const graph = sectionGraph(
    source,
    open,
    new Set(Object.keys(doors).map(Number)),
    rooms,
    roles,
    entry,
    exits.find(({ kind }) => kind === "down")?.position,
  );
  const furnished =
    furnishing &&
    furnishFacility(
      definition,
      furnishing,
      graph,
      tiles,
      doors,
      entities,
      occupied,
      spawn,
      floor,
      locks.map(({ control }) => control),
      entryRoom?.role,
    );
  const sceneCount = furnishing?.plan.traces?.scenes[definition.id]?.length ?? 0;
  if (
    furnished &&
    (furnishing?.planning || (!lastAttempt && furnished.sceneRooms.length < sceneCount))
  ) {
    return {
      tiles,
      doors,
      entities,
      graph,
      locks,
      ...furnished,
      route: undefined,
      danger: 0,
      timeline: undefined,
      corpses: undefined,
      blood: undefined,
      soot: undefined,
    };
  }
  if (furnished && furnishing) {
    const traces = placeTraces({
      ...furnishing,
      definition,
      map: furnished.facility,
      graph,
      doors,
      tiles,
      floor,
      power: furnished.power,
      entities,
      occupied,
      spawn,
      sceneRooms: furnished.sceneRooms,
      amenities: theme.laboratoryAmenities,
      entryRoom: entryRoom && graph.sections.find(({ role }) => role === entryRoom.role)?.id,
    });
    if (traces) {
      furnished.facility.traces = traces;
      const blackout = traces.events.find(({ kind }) => kind === "blackout");
      const zone = blackout && furnished.facility.rooms[blackout.room]?.zone;
      if (zone && Object.hasOwn(furnished.power, zone)) {
        furnished.power[zone] = false;
      }
    }
  }
  const incident = theme.containment;
  const outbreak =
    extendedLab && incident && furnished && furnishing
      ? (() => {
          const site = {
            entry,
            serviceExit: exits.find(({ kind }) => kind === "down")?.position,
            occupied,
            reserved,
            map: furnished.facility,
            graph,
            plan: furnishing.plan,
            content: furnishing.content,
            location: {
              id: definition.id,
              width,
              height: source.height,
              tiles,
              doors,
              entities,
              explored: new Uint8Array(0),
              power: furnished.power,
            },
          };
          const seed = furnishing.plan.levels[definition.id]!.seed;
          const amenities = theme.laboratoryAmenities;
          if (amenities?.shift?.security) {
            furnishSurveillance(site, amenities, theme.lever, spawn);
          }
          return theme.containmentAftermath
            ? generateContainmentAftermath(
                incident,
                theme.containmentAftermath,
                site,
                createRngState(deriveSeed(seed, "containment-aftermath")),
                amenities?.shift,
                theme.laboratoryAmenities?.terminalRoles,
              )
            : simulateContainment(
                incident,
                site,
                createRngState(deriveSeed(seed, "containment")),
                recordContainment,
              );
        })()
      : undefined;
  let incidentDanger = 0;
  if (outbreak && furnished && furnishing && theme.containment) {
    const routes = "routes" in outbreak ? outbreak.routes : undefined;
    if (routes) {
      for (const event of furnishing.plan.traces?.incident?.events ?? []) {
        if (
          event.phase === "power" &&
          event.level === definition.id &&
          event.circuit &&
          Object.hasOwn(furnished.power, event.circuit)
        ) {
          furnished.power[event.circuit] = false;
        }
      }
    }
    for (const [key, open] of Object.entries(outbreak.doorStates)) {
      const cell = Number(key);
      const door = doors[cell]!;
      door.open = open;
      tiles[cell] = open ? door.openTile : door.closedTile;
    }
    for (const { entity, cost } of outbreak.survivors) {
      spawn(cellIndex(entity.position!, width), {
        templateId: entity.templateId,
        staff: entity.staff,
        actor: { nextActAt: 0 },
        health: entity.health,
        inventory: entity.inventory,
        equipment: entity.equipment,
      });
      incidentDanger += cost;
    }
    const materials = furnishing.content.traces?.materials;
    const template = furnishing.content.traces?.documents[theme.containment.report];
    if (outbreak.report !== undefined && outbreak.role !== undefined && materials && template) {
      const id = `${definition.id}.containment`;
      spawn(outbreak.report, {
        item: {
          id: 0,
          templateId: materials.papers[template.media],
          count: 1,
          readable: {
            id,
            ...(template.media === "device" && {
              device: pdaDevice(furnishing.plan.levels[definition.id]!.seed, id),
            }),
            template: theme.containment.report,
            params: { room: { kind: "room", role: outbreak.role } },
          },
        },
      });
    }
    const sceneCells = new Set(occupied);
    for (const { position, item, container, staff, inventory, object, templateId } of Object.values(
      outbreak.arena.entities,
    )) {
      if (position && container && object && templateId) {
        spawn(cellIndex(position, width), { container, staff, inventory, object, templateId });
      }
      if (position && item) {
        const cell = cellIndex(position, width);
        const landing =
          !routes && (sceneCells.has(cell) || doors[cell]?.open === false)
            ? cardinalCells(source, cell).find(
                (neighbor) =>
                  !occupied.has(neighbor) &&
                  !doors[neighbor] &&
                  furnishing.content.tiles[tiles[neighbor]!]?.passable,
              )
            : cell;
        if (landing !== undefined) {
          spawn(landing, { item });
        }
      }
    }
    if (furnished.facility.traces) {
      furnished.facility.traces = {
        ...furnished.facility.traces,
        ...(routes && { routes }),
        events: [
          ...furnished.facility.traces.events,
          ...outbreak.breaches.map(({ room, cell }) => ({ kind: "breach" as const, room, cell })),
        ],
      };
    }
    if (theme.containmentAftermath) {
      for (const { position } of outbreak.corpses) {
        occupied.add(cellIndex(position, width));
      }
    }
  }
  const reachable = reachableCells(source, entry, open);
  const pool = rng
    .shuffle([...reachable])
    .filter(
      (cell) =>
        tiles[cell] === floor &&
        !occupied.has(cell) &&
        anchors.every((anchor) => chebyshevDistance(cellPoint(cell, width), anchor) > 3),
    );
  const section = (cell: number) => graph.sections[graph.byCell[cell]!];
  const fits = (spawn: Spawn, cell: number) => {
    const room = furnished?.facility.rooms[graph.byCell[cell]!];
    return !!room && (spawn.roles?.includes(room.role) || spawn.zones?.includes(room.zone));
  };
  const take = (cells: number[], preferred: (cell: number) => boolean): number | undefined => {
    const index = cells.findIndex((cell) => !occupied.has(cell) && preferred(cell));
    return index < 0 ? undefined : cells.splice(index, 1)[0];
  };

  const farthestRoom = graph.sections
    .filter(({ kind }) => kind === "room")
    .sort((a, b) => b.distance - a.distance)[0];
  const dangerBudget = theme.danger.base + (depth - 1) * theme.danger.perFloor;
  const remainingBudget = Math.max(0, dangerBudget - incidentDanger);
  let dangerLeft = remainingBudget;
  const boss = theme.boss;
  if (boss && depth >= boss.minDepth && boss.cost <= dangerBudget) {
    const cell = take(pool, (cell) => section(cell) === farthestRoom) ?? take(pool, () => true);
    if (cell !== undefined) {
      spawn(cell, { templateId: boss.id, actor: { nextActAt: 0 }, activity: "guard" });
      dangerLeft -= boss.cost;
    }
  }
  const nearDoor = new Set(
    Object.keys(doors).flatMap((cell) => cardinalCells(source, Number(cell))),
  );
  while (dangerLeft > 0) {
    const choices = theme.creatures.filter(
      ({ cost, minDepth = 1 }) => cost <= dangerLeft && depth >= minDepth,
    );
    if (choices.length === 0) {
      break;
    }
    const enemy = rng.weightedPick(choices.map((value) => ({ value, weight: value.weight })));
    const cell =
      take(
        pool,
        (cell) =>
          furnished?.facility.traces?.events.some(
            ({ kind, room }) => kind === "nest" && room === graph.byCell[cell],
          ) === true,
      ) ??
      take(pool, (cell) => !!fits(enemy, cell)) ??
      (enemy.guard ? take(pool, (cell) => nearDoor.has(cell)) : undefined) ??
      take(pool, () => true);
    if (cell === undefined) {
      break;
    }
    spawn(cell, {
      templateId: enemy.id,
      actor: { nextActAt: 0 },
      activity: enemy.guard ? "guard" : "wander",
    });
    dangerLeft -= enemy.cost;
  }
  const route = dungeonRoute({
    graph,
    definition,
    theme,
    tiles,
    doors,
    entities,
    locks,
    furnishing,
    facility: furnished?.facility,
    power: furnished?.power,
  });
  let ammo = theme.ammo;
  const lootCells = pool.filter((cell) => !occupied.has(cell));
  for (const loot of theme.loot) {
    if (!loot.reserved || loot.cost > supplies || depth < (loot.minDepth ?? 1)) {
      continue;
    }
    const cell = take(lootCells, (cell) => !!fits(loot, cell));
    if (cell !== undefined) {
      item(cell, loot.id, loot.count);
      supplies -= loot.cost;
    }
  }
  const rewards =
    theme.badgeLocks && furnished && furnishing && outbreak && "routes" in outbreak
      ? placeBadgeLocks(
          definition,
          theme.badgeLocks,
          furnishing,
          furnished.facility,
          graph,
          doors,
          entities,
          tiles,
          route,
          locks.map((lock) => lock.control),
          lootCells,
        )
      : undefined;
  // Roll once per room, so a large hall or a wall of lockers gets no extra tickets.
  const sites = graph.sections.map(({ id, role, deadEnd }) => ({
    id,
    role: furnished?.facility.rooms[id]?.role ?? role,
    deadEnd,
    cells: [] as number[],
    lockers: [] as ItemInstance[][],
  }));
  const locker = theme.laboratoryAmenities?.locker;
  for (const cell of lootCells) {
    if (route.distance[cell] !== -1) {
      sites[graph.byCell[cell]!]?.cells.push(cell);
    }
  }
  if (locker) {
    for (const entity of Object.values(entities)) {
      if (
        entity.object === locker &&
        entity.position &&
        entity.container &&
        entity.inventory?.items.length === 0
      ) {
        const cell = cellIndex(entity.position, width);
        if (route.distance[cell] !== -1) {
          sites[graph.byCell[cell]!]?.lockers.push(entity.inventory.items);
        }
      }
    }
  }
  for (const [room, reward] of rewards ?? []) {
    const site = sites[room]!;
    if (site.lockers.length) {
      site.lockers[0]!.push({ id: 0, templateId: reward, count: 1 });
    } else {
      item(site.cells[0]!, reward, 1);
    }
  }
  const available = sites.filter(
    (site) =>
      !rewards?.has(site.id) &&
      (site.cells.length || site.lockers.length) &&
      route.roomDistance[site.id] !== -1 &&
      !sanitary.has(site.role ?? ""),
  );
  const roomsWithLoot = available.filter((site) => graph.sections[site.id]?.kind === "room");
  const eligible = roomsWithLoot.length ? roomsWithLoot : available;
  const candidates = eligible.filter((site) => route.roomDistance[site.id]! >= 0);
  // Rooms opened from another floor get an independent chance, regardless of floor size.
  const revisit = eligible.filter(
    (site) =>
      route.roomDistance[site.id] === RETURN_VISIT &&
      rng.chance(furnishing?.template.lift?.rewardPercent ?? 50),
  );
  while (candidates.length || revisit.length) {
    const options = theme.loot.filter(
      ({ cost, count, minDepth = 1, ammo: rounds, reserved }) =>
        !reserved && depth >= minDepth && (rounds ? count <= ammo : cost <= supplies),
    );
    if (options.length === 0) {
      break;
    }
    const loot = rng.weightedPick(options.map((value) => ({ value, weight: value.weight })));
    const site =
      revisit.pop() ??
      rng.weightedPick(
        candidates.map((site) => {
          const distance = route.roomDistance[site.id]!;
          const room = furnished?.facility.rooms[site.id];
          const preferred =
            (site.role && loot.roles?.includes(site.role)) ||
            (room && loot.zones?.includes(room.zone));
          const bonus = preferred
            ? 4
            : site.deadEnd || (site.role && theme.lootRoles?.includes(site.role))
              ? 2
              : 1;
          return { value: site, weight: (12 + distance) * bonus };
        }),
      );
    const inLocker = site.lockers.length && (!site.cells.length || rng.chance(50));
    if (inLocker) {
      rng.pick(site.lockers).push({ id: 0, templateId: loot.id, count: loot.count });
    } else {
      item(rng.pick(site.cells), loot.id, loot.count);
    }
    if (route.roomDistance[site.id] !== RETURN_VISIT) {
      candidates.splice(candidates.indexOf(site), 1);
    }
    if (loot.ammo) {
      ammo -= loot.count;
    } else {
      supplies -= loot.cost;
    }
  }
  const box = furnishing?.content.traces?.materials.badgeBox;
  if (extendedLab && furnished && furnishing && box) {
    // A wall-mounted drop box leaves the entire walking surface and the route intact.
    const origin = exits.find((exit) => exit.kind === "up")?.position ?? entry;
    const random = new Rng(
      createRngState(deriveSeed(furnishing.plan.levels[definition.id]!.seed, "badge box")),
    );
    const blocked = new Set<number>();
    for (const entity of Object.values(entities)) {
      if (
        entity.position &&
        (entity.terminal ||
          (entity.object &&
            furnishing.content.objects?.[entity.object]?.pushStrength !== undefined))
      ) {
        blocked.add(cellIndex(entity.position, width));
      }
    }
    const queue = new Set([cellIndex(origin, width)]);
    for (const cell of queue) {
      const adjacent = cardinalCells(source, cell);
      const wall = adjacent.filter(
        (i) => tiles[i] === source.wall && !occupied.has(i) && !doors[i],
      );
      if (wall.length) {
        spawn(random.pick(wall), { object: box, container: true, inventory: { items: [] } });
        break;
      }
      for (const i of adjacent) {
        const door = doors[i];
        if (
          !blocked.has(i) &&
          (door ? !door.locked && !door.powered : furnishing.content.tiles[tiles[i]!]?.passable)
        ) {
          queue.add(i);
        }
      }
    }
  }
  return {
    tiles,
    doors,
    entities,
    graph,
    locks,
    ...furnished,
    route,
    danger: incidentDanger + remainingBudget - dangerLeft,
    timeline: outbreak?.timeline,
    corpses: outbreak?.corpses,
    blood: outbreak?.arena.blood,
    soot: outbreak?.arena.soot,
  };
}
