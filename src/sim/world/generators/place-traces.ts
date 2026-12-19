import { standsInWay } from "../../rules/terrain";
import { pdaDevice } from "../traces";
import type { DialogParam } from "../../dialog/types";
import { cellIndex, cellPoint } from "../../core/grid";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import type { ItemInstance } from "../../state/items";
import type { Entity } from "../../state/state";
import type { ContentRegistry } from "../../templates";
import type { FacilityMap, FacilityPlan, FacilityRoom, FacilityTemplate } from "../facility";
import type {
  FacilityTracesPlan,
  StaffMember,
  StaffRef,
  TraceDocument,
  TraceLevel,
  TraceTarget,
} from "../traces";
import type { Door, LocationDefinition } from "../world";
import type { GenerationTheme } from "./dungeon";
import { cardinalCells, reachableCells } from "./sections";
import type { SectionGraph } from "./sections";

export function assignStaff(
  content: ContentRegistry,
  template: FacilityTemplate,
  plan: FacilityTracesPlan,
  levels: readonly {
    readonly id: string;
    readonly width: number;
    readonly tiles: Uint16Array;
    readonly amenities?: GenerationTheme["laboratoryAmenities"];
    readonly aftermath?: GenerationTheme["containmentAftermath"];
    readonly facility?: FacilityMap;
    readonly entities: Record<number, Entity>;
    readonly doors?: Record<number, Door>;
  }[],
): StaffMember[] {
  const materials = content.traces?.materials;
  if (!materials || !template.traces?.staff?.length) {
    return [];
  }
  const rng = new Rng(createRngState(deriveSeed(plan.seed, "staff")));
  const rooms = levels.flatMap((level) =>
    (level.facility?.rooms ?? []).map((room) => ({
      room,
      level: level.id,
      width: level.width,
      tiles: level.tiles,
      amenities: level.amenities,
      entities: level.entities,
      doors: level.doors,
    })),
  );
  const personalSpots = rng.shuffle(
    rooms.flatMap(({ room, level, width, tiles, entities, amenities }) => {
      if (amenities) {
        return room.role === amenities.staffRoom
          ? room.cells
              .filter((cell) => tiles[cell] === amenities.lockerTile)
              .map(() => ({ level, room: room.id }))
          : [];
      }
      return room.role === template.traces?.cabinRole
        ? Object.values(entities).flatMap(({ position, object }) =>
            position && object === materials.bed && room.cells.includes(cellIndex(position, width))
              ? [{ level, room: room.id }]
              : [],
          )
        : [];
    }),
  );
  const names = rng.shuffle(
    content.traces!.names.flatMap(({ first, last }) =>
      first.flatMap((name) => last.map((surname) => ({ name, surname }))),
    ),
  );
  const staff: StaffMember[] = [];
  const usedWorks = new Set<string>();
  for (const [job, spec] of template.traces.staff.entries()) {
    for (let slot = 0; slot < spec.count; slot += 1) {
      let fate = rng.pick(spec.fates);
      const candidates = rng
        .shuffle(rooms)
        .filter(
          ({ level, room }) =>
            room.cells.length >= 6 &&
            (!spec.zone || room.zone === spec.zone) &&
            spec.workRoles.includes(room.role) &&
            !usedWorks.has(`${level}:${room.id}`),
        )
        .sort((a, b) => spec.workRoles.indexOf(a.room.role) - spec.workRoles.indexOf(b.room.role));
      const refuge =
        fate === "barricaded" &&
        candidates.find(
          ({ room, width, doors, entities }) =>
            room.doors.length === 1 &&
            room.doors.every(
              (cell) => doors?.[cell] && !doors[cell]?.locked && !doors[cell]?.powered,
            ) &&
            !Object.values(entities).some(
              ({ position, terminal, controls, schematic }) =>
                position &&
                (terminal || controls || schematic) &&
                room.cells.includes(cellIndex(position, width)),
            ),
        );
      if (fate === "barricaded" && !refuge && spec.fates.includes("died")) {
        fate = "died";
      }
      const work = refuge || candidates[0];
      if (!work || !personalSpots.length || !names.length) {
        continue;
      }
      const cabin = personalSpots.pop()!;
      usedWorks.add(`${work.level}:${work.room.id}`);
      staff.push({
        id: `${job}-${slot}`,
        ...names.pop()!,
        job: String(job),
        clearance: spec.clearance,
        cabin,
        work: { level: work.level, room: work.room.id },
        fate,
      });
    }
  }
  if (!levels.some(({ amenities }) => amenities?.shift)) {
    return staff;
  }
  const shifts = rng.shuffle(
    (content.traces?.shiftNames ?? []).flatMap(({ first, last }) =>
      first.flatMap((name) => last.map((surname) => ({ name, surname }))),
    ),
  );
  for (const level of levels) {
    const { amenities, aftermath } = level;
    const shift = amenities?.shift;
    if (!shift || !aftermath) {
      continue;
    }
    const random = new Rng(createRngState(deriveSeed(plan.seed, level.id, "roster")));
    const local = rooms.filter((room) => room.level === level.id);
    const seats = (role: string) => {
      const slots = local.flatMap(({ room }) => {
        if (room.role !== role) {
          return [];
        }
        const reserved = staff.filter(
          ({ cabin }) => cabin.level === level.id && cabin.room === room.id,
        ).length;
        const capacity = room.cells.filter(
          (cell) => level.tiles[cell] === amenities.lockerTile,
        ).length;
        const block = { room: room.id, available: capacity - reserved, reserved: reserved > 0 };
        return Array.from({ length: block.available }, () => block);
      });
      // Shuffle individual slots as before so the roster stays the same for a given seed.
      // Pack them by room, taking reserved rooms first, then the largest, from the end.
      return [...new Set(random.shuffle(slots))]
        .sort((a, b) => Number(a.reserved) - Number(b.reserved) || a.available - b.available)
        .flatMap(({ room, available }) =>
          Array.from({ length: available }, () => ({ level: level.id, room })),
        );
    };
    const personnel = seats(amenities.staffRoom);
    const security = seats(shift.guardRoom);
    const support = shift.support;
    const supportSeats = support ? seats(support.room) : [];
    const depth = template.levels.findIndex(({ id }) => id === level.id);
    const jobs = template.traces.staff;
    const start = staff.length;
    function addGroup(
      group: string,
      titles: readonly (string | undefined)[],
      losses: number,
      headcount: number,
      cabins: { level: string; room: number }[],
      zone?: string,
    ): number {
      const options = jobs.flatMap((job, index) => (titles.includes(job.title) ? [index] : []));
      const specialists =
        content.traces?.incident?.workstations?.flatMap(({ job, terminal }) => {
          const index = options.find((index) => jobs[index]?.title === job);
          const station = Object.values(level.entities).find(
            (entity) => entity.terminal === terminal,
          );
          const room =
            station?.position && level.facility?.byCell[cellIndex(station.position, level.width)];
          return index !== undefined && room ? [{ index, room: room - 1 }] : [];
        }) ?? [];
      let added = 0;
      for (let member = 0; member < headcount && options.length; member += 1) {
        const specialist = specialists[member];
        const preferred = options.filter((index) =>
          jobs[index]?.workRoles.some((role) =>
            local.some(({ room }) => (!zone || room.zone === zone) && room.role === role),
          ),
        );
        const index = specialist?.index ?? random.pick(preferred.length ? preferred : options);
        const job = jobs[index]!;
        const posts = local.filter(
          ({ room }) => (!zone || room.zone === zone) && job.workRoles.includes(room.role),
        );
        const cabin =
          cabins.pop() ??
          (group === "guard" && !amenities?.shift?.security ? personnel.pop() : undefined);
        const name = cabin && shifts.pop();
        if (!cabin || !name) {
          break;
        }
        const post = specialist?.room ?? (posts.length ? random.pick(posts).room.id : cabin.room);
        staff.push({
          ...name,
          id: `shift-${depth + 1}-${group}-${member + 1}`,
          job: String(index),
          clearance: job.clearance,
          cabin,
          work: { level: level.id, room: post },
          fate: member < losses ? "died" : "left",
        });
        added += 1;
      }
      return added;
    }
    const guards = random.int(aftermath.guards.min, aftermath.guards.max);
    addGroup("guard", [shift.guardJobs[depth]], guards, guards + random.int(0, 2), security);
    const losses = random.int(aftermath.technicians.min, aftermath.technicians.max);
    const research = addGroup(
      "lab",
      shift.technicianJobs,
      losses,
      losses + random.int(3, 5),
      personnel,
    );
    if (support) {
      const area = (zone: string) =>
        local.reduce((size, { room }) => size + (room.zone === zone ? room.cells.length : 0), 0);
      const count = Math.min(
        supportSeats.length,
        Math.round((research * area(support.zone) * 0.8) / Math.max(1, area(support.researchZone))),
      );
      addGroup(
        "support",
        support.jobs,
        Math.round((count * losses) / Math.max(1, research)),
        count,
        supportSeats,
        support.zone,
      );
    }
    // Move posts in surplus changing rooms to an occupied room of the same kind.
    const used = new Set(
      staff.filter(({ cabin }) => cabin.level === level.id).map(({ cabin }) => cabin.room),
    );
    for (let index = start; index < staff.length; index += 1) {
      const person = staff[index]!;
      const room = level.facility?.rooms[person.work.room];
      if (
        !room ||
        used.has(room.id) ||
        (room.role !== amenities.staffRoom && room.role !== support?.room)
      ) {
        continue;
      }
      const active = local.find(
        ({ room: other }) => other.role === room.role && used.has(other.id),
      );
      if (active) {
        staff[index] = { ...person, work: { level: level.id, room: active.room.id } };
      }
    }
    if (shift.mutantPercent) {
      const fallen = staff.flatMap(({ fate }, index) =>
        index >= start && fate === "died" ? [index] : [],
      );
      const converted = Math.round((fallen.length * shift.mutantPercent) / 100);
      for (const index of random.shuffle(fallen).slice(0, converted)) {
        staff[index] = { ...staff[index]!, fate: "wanders" };
      }
    }
  }
  return staff;
}

interface Placement {
  readonly definition: LocationDefinition;
  readonly content: ContentRegistry;
  readonly template: FacilityTemplate;
  readonly plan: FacilityPlan;
  readonly map: FacilityMap;
  readonly graph: SectionGraph;
  readonly doors: Record<number, Door>;
  readonly tiles: Uint16Array;
  readonly floor: number;
  readonly power: Record<string, boolean>;
  readonly entities: Record<number, Entity>;
  readonly occupied: Set<number>;
  readonly spawn: (cell: number, entity: Omit<Entity, "id" | "position">) => void;
  readonly sceneRooms: readonly { readonly id: string; readonly room: number }[];
  readonly entryRoom?: number;
  readonly amenities?: GenerationTheme["laboratoryAmenities"];
}

export function placeTraces({
  definition,
  content,
  template,
  plan,
  map,
  graph,
  doors,
  tiles,
  floor,
  power,
  entities,
  occupied,
  spawn,
  sceneRooms,
  entryRoom,
  amenities,
}: Placement): TraceLevel | undefined {
  const { traces } = plan;
  const data = content.traces;
  const rules = template.traces;
  if (
    !data ||
    !rules ||
    !traces ||
    plan.legacy.includes(definition.id) ||
    definition.source.kind === "map"
  ) {
    return;
  }
  const grid = definition.source;
  const { id } = definition;
  if (amenities?.unusedLocker && amenities.shift) {
    // The planning pass reserves possible sites. Only furnish the ones the roster needs.
    const local = traces.staff.filter(({ cabin }) => cabin.level === id);
    const counts = new Map<number, number>();
    for (const { cabin } of local) {
      counts.set(cabin.room, (counts.get(cabin.room) ?? 0) + 1);
    }
    // Allow one extra per room, up to 10% across the floor. Personal lockers take priority.
    let spare = Math.ceil(local.length / 10);
    const { guardRoom, support } = amenities.shift;
    const dedicated = [amenities.staffRoom, support?.room, guardRoom];
    const order = [...map.rooms].sort(
      (a, b) => Number(counts.has(b.id)) - Number(counts.has(a.id)),
    );
    for (const room of order) {
      let keep = counts.get(room.id) ?? 0;
      const unused = keep === 0 && dedicated.includes(room.role);
      if (unused && room.role !== guardRoom) {
        map.rooms[room.id] = { ...room, role: template.fallback };
      }
      const slots = room.cells.filter((cell) => tiles[cell] === amenities.lockerTile);
      if (!unused && spare > 0 && slots.length > keep) {
        spare -= 1;
        keep += 1;
      }
      for (const cell of slots.slice(keep)) {
        tiles[cell] = floor;
      }
    }
  }
  const levelIndex = template.levels.findIndex((level) => level.id === id);
  const rng = new Rng(createRngState(deriveSeed(traces.seed, id)));
  const materials = data.materials;
  const scenes: TraceLevel["scenes"][number][] = [];
  const fragments: TraceLevel["fragments"][number][] = [];
  const patterns: TraceLevel["patterns"][number][] = [];
  const events: TraceLevel["events"][number][] = [];
  const wet = amenities?.toilets;
  const safeRooms = new Set(entryRoom === undefined ? [] : [entryRoom]);
  if (wet) {
    for (const room of map.rooms) {
      if (
        [
          wet.men,
          wet.women,
          wet.stall,
          amenities!.staffRoom,
          amenities!.compactRole,
          amenities!.shift?.guardRoom,
          amenities!.shift?.support?.room,
        ].includes(room.role)
      ) {
        safeRooms.add(room.id);
      }
    }
  }
  const reserved = new Set(
    [definition.entry, ...definition.exits.map(({ position }) => position)].map((point) =>
      cellIndex(point, grid.width),
    ),
  );
  const blocked = new Set(
    Object.values(entities).flatMap(({ position, object, terminal }) =>
      position && (terminal || standsInWay(content, object))
        ? [cellIndex(position, grid.width)]
        : [],
    ),
  );
  const passable = (cell: number) =>
    !blocked.has(cell) &&
    (doors[cell]
      ? !doors[cell]?.locked && !doors[cell]?.powered
      : content.tiles[tiles[cell]!]?.passable === true);
  const access = () => reachableCells(grid, definition.entry, passable);
  let places = access();
  const toRoom = (cell: number) => map.rooms[map.byCell[cell]! - 1];
  const open = (cell: number) => !occupied.has(cell) && !doors[cell] && tiles[cell] === floor;
  const byWall = (cell: number) =>
    "wall" in grid &&
    cardinalCells(grid, cell).some((next) => !doors[next] && tiles[next] === grid.wall);
  // Lockers and safes stand only in rooms: in a corridor they would block the way.
  const inRoom = (cell: number) => graph.sections[toRoom(cell)?.id ?? -1]?.kind === "room";
  /** A safe takes its cell, so it must not cut a room in two or close a door. */
  const roomForSafe = (cell: number) => {
    const room = toRoom(cell);
    if (!room) {
      return false;
    }
    const around = new Set(
      [...room.cells, ...room.doors].filter(
        (next) =>
          next !== cell &&
          !blocked.has(next) &&
          (!!doors[next] || content.tiles[tiles[next]!]?.passable === true),
      ),
    );
    const start = cardinalCells(grid, cell).find((next) => around.has(next) && !doors[next]);
    return (
      start !== undefined &&
      reachableCells(grid, cellPoint(start, grid.width), (next) => around.has(next)).size ===
        around.size
    );
  };
  /** Every personal locker belongs to somebody: first of all to those who work in its room. */
  const lockerOwner = (cell: number): StaffRef | undefined => {
    const room = toRoom(cell)?.id;
    // Nobody has two lockers in one room.
    const others = traces.staff.filter(({ cabin }) => cabin.level !== id || cabin.room !== room);
    const here = others.filter(({ work }) => work.level === id);
    const near = here.filter(({ work }) => work.room === room);
    const owners = near.length ? near : here.length ? here : others;
    return owners.length
      ? { facility: template.id, id: owners[cell % owners.length]!.id }
      : undefined;
  };
  const use = (room: FacilityRoom | undefined, nearDoor = false): number | undefined => {
    if (!room) {
      return;
    }
    const free = room.cells.filter(open);
    if (nearDoor) {
      return (
        free.find((cell) => cardinalCells(grid, cell).some((next) => room.doors.includes(next))) ??
        free[0]
      );
    }
    return free.length ? rng.pick(free) : undefined;
  };
  const staffRef = (person: StaffMember) => ({ facility: template.id, id: person.id });
  const authored = traces.staff.filter(({ job }) => (rules.staff?.[Number(job)]?.count ?? 0) > 0);
  const preferredStaff = authored.find((person) => person.work.level === id) ?? authored[0];
  function document(
    templateId: string,
    slot: string,
    options: {
      staff?: StaffRef;
      room?: string;
      holder?: string;
      codeKey?: string;
      oldCode?: string;
    } = {},
    fragment?: TraceDocument["fragment"],
  ): TraceDocument {
    const sources = data!.documents[templateId]?.params;
    const staff = options.staff ?? (preferredStaff && staffRef(preferredStaff));
    // A note that names a room next to the code tells which lock it opens.
    const place =
      Object.values(sources ?? {}).includes("room") && options.room
        ? content.roomRoles?.[options.room]?.nameKey
        : undefined;
    const params: NonNullable<TraceDocument["params"]> = Object.fromEntries(
      Object.entries(sources ?? {}).flatMap<[string, DialogParam]>(([key, source]) => {
        switch (source) {
          case "staff":
          case "job":
            return [
              [
                key,
                staff
                  ? { kind: "staff", staff, field: source === "staff" ? "name" : "job" }
                  : { kind: "literal", value: "—" },
              ],
            ];
          case "room":
            return [[key, { kind: "room", role: options.room ?? "empty" }]];
          case "holder":
            return [[key, { kind: "label", key: options.holder ?? "trace.object.locker" }]];
          case "code":
            return options.codeKey
              ? [[key, { kind: "code", key: options.codeKey, ...(place && { place }) }]]
              : [];
          case "oldCode":
            return [[key, { kind: "literal", value: options.oldCode ?? "—" }]];
        }
      }),
    );
    const documentId = `${id}.${slot}`;
    return {
      id: documentId,
      template: templateId,
      ...(data!.documents[templateId]?.media === "device" && {
        device: pdaDevice(traces!.seed, documentId, options.staff ?? (sources?.["staff"] && staff)),
      }),
      ...(sources && { params }),
      ...(fragment && { fragment }),
    };
  }
  function leaveDocument(cell: number, doc: TraceDocument, sign = false) {
    if (sign) {
      spawn(cell, { object: materials.sign, readable: doc });
    } else {
      const media = data!.documents[doc.template]!.media;
      spawn(cell, {
        item: { id: 0, templateId: materials.papers[media], count: 1, readable: doc },
      });
    }
  }
  function protect(room: FacilityRoom | undefined) {
    if (room) {
      safeRooms.add(room.id);
    }
  }
  for (const cell of reserved) {
    protect(toRoom(cell));
  }
  for (const entity of Object.values(entities)) {
    if ((entity.controls || entity.schematic) && entity.position) {
      protect(toRoom(cellIndex(entity.position, grid.width)));
    }
  }
  function barricade(room: FacilityRoom, door: number): void {
    delete doors[door];
    tiles[door] = materials.charred;
    spawn(door, { object: materials.barricade });
    protect(room);
    events.push({ kind: "barricade", room: room.id, cell: door });
  }
  for (const placement of sceneRooms) {
    const scene = data.scenes[placement.id];
    const room = map.rooms[placement.room];
    const cell = use(room);
    if (!scene || cell === undefined) {
      continue;
    }
    leaveDocument(cell, document(scene.document, `scene.${placement.id}`));
    const other = use(room);
    if (other !== undefined) {
      if (scene.object) {
        spawn(other, { object: scene.object });
      } else if (scene.creature) {
        spawn(other, { actor: { nextActAt: 0 }, templateId: scene.creature });
      }
    }
    protect(room);
    scenes.push(placement);
  }
  for (const person of authored) {
    const staff = staffRef(person);
    const badge = (slot: string): ItemInstance => ({
      id: 0,
      templateId: materials.badge,
      count: 1,
      staff,
      readable: document("badge", slot, { staff }),
    });
    const provisions = { id: 0, templateId: materials.loot, count: 1 };
    if (person.cabin.level === id) {
      // No name plates by the doors: on the map they looked like crates in the corridors.
      const cabin = map.rooms[person.cabin.room];
      const locker =
        amenities && cabin?.role === amenities.staffRoom
          ? cabin.cells.find((cell) => tiles[cell] === amenities.lockerTile && !occupied.has(cell))
          : cabin && graph.sections[cabin.id]?.kind === "room"
            ? use(cabin)
            : undefined;
      if (locker !== undefined) {
        if (amenities && !amenities.locker && tiles[locker] === amenities.lockerTile) {
          tiles[locker] = floor;
        }
        spawn(locker, {
          object: materials.locker,
          container: true,
          staff,
          inventory: { items: [provisions] },
        });
      }
      protect(cabin);
    }
    if (person.work.level === id) {
      const work = map.rooms[person.work.room];
      const at = use(work);
      if (at !== undefined && person.fate !== "left") {
        const inventory = { items: [badge(`badge.${person.id}`), { ...provisions }] };
        const former =
          person.fate === "wanders" &&
          Object.values(content.creatures).find((creature) => creature?.formerStaff);
        if (former) {
          spawn(at, {
            staff,
            templateId: former.id,
            actor: { nextActAt: 0 },
            inventory,
            tetherZone: work?.zone,
          });
        } else {
          spawn(at, { staff, object: materials.remains, container: true, inventory });
        }
      }
      const terminal =
        work &&
        Object.values(entities).find(
          (entity) =>
            entity.terminal &&
            entity.position &&
            work.cells.includes(cellIndex(entity.position, grid.width)),
        );
      if (terminal) {
        entities[terminal.id] = { ...terminal, staff };
      } else if (
        materials.terminal &&
        work &&
        (!amenities?.terminalRoles || amenities.terminalRoles.includes(work.role))
      ) {
        const fixture = Object.values(entities).find(
          (entity) =>
            entity.position &&
            work.cells.includes(cellIndex(entity.position, grid.width)) &&
            entity.object === template.traces?.desk,
        );
        const desk = fixture?.position && cellIndex(fixture.position, grid.width);
        if (fixture && desk !== undefined && fixture.position) {
          const count = access().size;
          blocked.add(desk);
          if (access().size === count - Number(places.has(desk))) {
            entities[fixture.id] = {
              id: fixture.id,
              staff,
              position: fixture.position,
              terminal: materials.terminal,
              ...(template.switch && { powered: { circuit: work.zone } }),
            };
          } else {
            blocked.delete(desk);
          }
        }
      }
      const entry = work?.doors[0];
      if (
        person.fate === "barricaded" &&
        work &&
        at !== undefined &&
        entry !== undefined &&
        !rules.keepMainRouteClear &&
        !safeRooms.has(work.id) &&
        graph.sections[work.id]?.deadEnd &&
        !!doors[entry] &&
        !doors[entry]?.locked &&
        !doors[entry]?.powered
      ) {
        barricade(work, entry);
        places = access();
      }
      protect(work);
    }
  }
  function fits(room: FacilityRoom, target?: TraceTarget) {
    return (
      room.cells.length >= (target?.minArea ?? 4) &&
      (!target?.zone || room.zone === target.zone) &&
      (!target?.role || room.role === target.role)
    );
  }
  const rooms = graph.sections.flatMap(({ id, kind }) => (kind === "room" ? [map.rooms[id]!] : []));
  for (const [story, levels] of Object.entries(traces.stories)) {
    const spec = data.stories[story];
    if (!spec) {
      continue;
    }
    for (const [index, fragment] of spec.fragments.entries()) {
      if (levels[index] !== id) {
        continue;
      }
      const target = fragment.targets.find(
        (target) =>
          target.facility === template.id &&
          (!target.levels || target.levels.includes(levelIndex + 1)),
      );
      const possible = rng
        .shuffle(rooms)
        .filter(
          (room) => fits(room, target) && room.cells.some((cell) => places.has(cell) && open(cell)),
        );
      const room = possible.find(({ id }) => !safeRooms.has(id)) ?? possible[0];
      const cell = room?.cells.find((cell) => places.has(cell) && open(cell));
      if (room && cell !== undefined) {
        const person = traces.staff.find(
          ({ job }) => rules.staff?.[Number(job)]?.title === spec.staffJob,
        );
        leaveDocument(
          cell,
          document(
            fragment.document,
            `story.${story}.${fragment.id}`,
            {
              staff: person && staffRef(person),
              room: room.role,
            },
            { story, id: fragment.id },
          ),
        );
        protect(room);
        fragments.push({ story, id: fragment.id, room: room.id, cell });
      }
    }
  }

  if (amenities?.locker && amenities.shift) {
    const unusedLocker = amenities.unusedLocker;
    const rotation = new Rng(createRngState(deriveSeed(traces.seed, id, "lockers")));
    for (const room of map.rooms) {
      const occupants = rotation.shuffle(
        traces.staff.filter(
          (person) =>
            person.cabin.level === id &&
            person.cabin.room === room.id &&
            rules.staff?.[Number(person.job)]?.count === 0,
        ),
      );
      for (const cell of room.cells) {
        if (tiles[cell] !== amenities.lockerTile || occupied.has(cell)) {
          continue;
        }
        const person = occupants.pop();
        if (
          !person &&
          unusedLocker &&
          [amenities.staffRoom, amenities.shift.guardRoom, amenities.shift.support?.room].includes(
            room.role,
          )
        ) {
          spawn(cell, { object: unusedLocker });
          continue;
        }
        const staff = person ? staffRef(person) : lockerOwner(cell);
        const keepsake =
          rotation.chance(15) && amenities.shift.keepsakes.length
            ? rotation.pick(amenities.shift.keepsakes)
            : undefined;
        const loot = keepsake
          ? [
              {
                id: 0,
                templateId: keepsake,
                count: 1,
                ...(keepsake === materials.papers.device &&
                  staff && {
                    readable: document("shiftDevice", `locker.${staff.id}`, { staff }),
                  }),
              },
            ]
          : [];
        if (room.role === amenities.shift.guardRoom) {
          for (const { item, chance, count } of amenities.shift.security?.lockerLoot ?? []) {
            if (rotation.chance(chance)) {
              loot.push({ id: 0, templateId: item, count: count ?? 1 });
            }
          }
        }
        spawn(cell, {
          object: amenities.locker,
          staff,
          container: true,
          inventory: { items: loot },
        });
      }
    }
  }

  const branches = graph.sections.flatMap((section) => {
    const room = map.rooms[section.id]!;
    const door = room.doors[0];
    return section.kind === "room" &&
      section.deadEnd &&
      room.doors.length === 1 &&
      door !== undefined &&
      !!doors[door] &&
      !doors[door]?.locked &&
      !doors[door]?.powered &&
      places.has(door)
      ? [{ room, door }]
      : [];
  });
  const suitableBranch = () => branches.find(({ room }) => !safeRooms.has(room.id));
  const storage = (
    kind: "remains" | "locker" | "safe",
    items: ItemInstance[],
    staff?: StaffRef,
  ) => ({ object: materials[kind], staff, container: true as const, inventory: { items } });
  const textCells = () => [...places].filter(open);
  const writeClue = (
    cell: number,
    text: string,
    slot: string,
    room?: string,
    holder?: string,
    sign = false,
  ) => leaveDocument(cell, document(text, slot, { room, holder }), sign);
  for (const [ordinal, patternId] of (rules.patterns ?? []).entries()) {
    const spec = data.patterns[patternId];
    if (!spec) {
      continue;
    }
    // Use independent indices so a floor always gets a different text and slot combination.
    const text =
      spec.texts[
        (levelIndex + rngOffset(traces.seed, patternId, spec.texts.length)) % spec.texts.length
      ]!;
    const clueStyle = spec.clues[(levelIndex + ordinal) % spec.clues.length]!;
    const candidates = textCells();
    const clue = candidates[Math.min(ordinal + 4, candidates.length - 1)];
    if (clue === undefined) {
      continue;
    }
    if (spec.kind === "responsible") {
      const branch = suitableBranch();
      if (!branch) {
        continue;
      }
      const { room, door } = branch;
      const reachableFromOutside = new Set(room.cells);
      const approach = cardinalCells(grid, door).find((cell) => !reachableFromOutside.has(cell));
      const version = spec.holders[(levelIndex + 2) % spec.holders.length]!;
      const outside = (cell: number) => !reachableFromOutside.has(cell) && cell !== door;
      const clueCell =
        approach !== undefined && open(approach) && places.has(approach)
          ? approach
          : textCells().find(outside);
      const holders = textCells().filter(
        (cell) =>
          outside(cell) &&
          cell !== clueCell &&
          (!amenities || version === "remains" || version === "safe" || byWall(cell)) &&
          (version !== "safe" || roomForSafe(cell)) &&
          // Anything but remains may turn into a locker, and lockers stay in rooms.
          (version === "remains" || inRoom(cell)),
      );
      const distant = holders.filter((cell) => toRoom(cell)?.zone !== room.zone);
      const twist = spec.turns?.[levelIndex % spec.turns.length];
      const pool = twist === "movedHolder" && distant.length ? distant : holders;
      const holder = pool.length ? rng.pick(pool) : undefined;
      if (holder === undefined || clueCell === undefined) {
        continue;
      }
      const holderRoom = toRoom(holder);
      const owner =
        traces.staff.find(
          (person) => person.work.level === id && person.work.room === holderRoom?.id,
        ) ?? preferredStaff;
      const staff = owner && staffRef(owner);
      const candidate =
        spec.barriers[
          (levelIndex + rngOffset(traces.seed, patternId, spec.barriers.length)) %
            spec.barriers.length
        ]!;
      const controller = Object.values(entities).find(
        (entity) =>
          entity.controls?.circuit === room.zone &&
          entity.position &&
          places.has(cellIndex(entity.position, grid.width)),
      );
      const method = candidate === "power" && !controller ? "code" : candidate;
      const key = `trace.${id}.${patternId}`;
      const code = String(rng.int(0, 9999)).padStart(4, "0");
      const older = String((Number(code) + 137) % 10000).padStart(4, "0");
      const kind = version === "remains" || version === "safe" ? version : "locker";
      const label = version === "device" ? "trace.item.device" : `trace.object.${kind}`;
      let holderCell = holder;
      let holderLabel = label;
      if (method === "power" && controller?.position) {
        holderCell = cellIndex(controller.position, grid.width);
        holderLabel = "facility.object.switch";
        doors[door]!.powered = { circuit: room.zone };
      } else {
        doors[door]!.locked = true;
        if (method === "code") {
          doors[door] = { ...doors[door]!, codeLock: { codeKey: key, length: 4 } };
        } else {
          doors[door]!.access = key;
        }
        const codeNote =
          twist === "changedCode"
            ? "codeChanged"
            : data.documents["codeRoom"] && room.role !== "empty" && rngOffset(key, traces.seed, 2)
              ? "codeRoom"
              : "code";
        const saved =
          method === "code"
            ? document(codeNote, `key.${patternId}`, {
                staff,
                room: room.role,
                codeKey: key,
                oldCode: older,
              })
            : document("badge", `key.${patternId}`, { staff });
        const item: ItemInstance = {
          id: 0,
          templateId:
            method === "key"
              ? materials.keycard
              : materials.papers[data.documents[saved.template]!.media],
          count: 1,
          readable: saved,
          staff,
          ...(method === "key" && { access: key }),
        };
        const former =
          version === "staff" &&
          Object.values(content.creatures).find((creature) => creature?.formerStaff);
        if (former && !rules.keepMainRouteClear) {
          spawn(holder, {
            templateId: former.id,
            actor: { nextActAt: 0 },
            inventory: { items: [item] },
            tetherZone: holderRoom?.zone,
          });
          holderLabel = former.nameKey ?? label;
        } else if (version === "device" && method === "code") {
          leaveDocument(holder, saved);
        } else {
          spawn(holder, storage(kind, [item], kind === "locker" ? lockerOwner(holder) : undefined));
          if (kind === "safe") {
            blocked.add(holder);
          }
        }
      }
      writeClue(
        clueCell,
        text,
        `pattern.${patternId}`,
        toRoom(holderCell)?.role,
        holderLabel,
        clueStyle === "sign",
      );
      protect(room);
      protect(toRoom(clueCell));
      protect(toRoom(holderCell));
      places = access();
      const spots = room.cells.filter((cell) => open(cell) && roomForSafe(cell));
      if (spots.length) {
        const reward = rng.pick(spots);
        spawn(reward, storage("safe", [{ id: 0, templateId: materials.loot, count: 2 }]));
        blocked.add(reward);
      }
      patterns.push({
        id: patternId,
        text,
        variant: [method, version, clueStyle, twist].filter(Boolean).join("."),
        dependency: {
          id: key,
          barrier: door,
          holder: holderCell,
          clue: clueCell,
          method,
          ...(method === "code" && { codeKey: key, code }),
        },
      });
    } else if (spec.kind === "cache") {
      const canHideLocker = (cell: number) =>
        places.has(cell) && open(cell) && (!amenities || byWall(cell));
      const room = rooms.find((room) => !safeRooms.has(room.id) && room.cells.some(canHideLocker));
      const cell = room?.cells.find((cell) => canHideLocker(cell) && cell !== clue);
      if (room && cell !== undefined) {
        spawn(
          cell,
          storage("locker", [{ id: 0, templateId: materials.loot, count: 1 }], lockerOwner(cell)),
        );
        writeClue(clue, text, `pattern.${patternId}`, room.role);
        protect(room);
        protect(toRoom(clue));
        patterns.push({ id: patternId, text, variant: spec.kind });
      }
    } else if (
      spec.kind === "loop" &&
      levelIndex === 0 &&
      traces.ending &&
      traces.ending !== "none"
    ) {
      const title = traces.ending === "exit" ? "departure" : text;
      writeClue(clue, title, `pattern.${patternId}`, undefined, undefined, clueStyle === "sign");
      protect(toRoom(clue));
      patterns.push({ id: patternId, text, variant: traces.ending });
    } else if (spec.kind === "power") {
      const circuit = Object.entries(doors).find(
        ([, door]) => door.powered && door.powered.circuit !== "main",
      );
      const controller =
        circuit &&
        Object.values(entities).find(
          (entity) => entity.position && entity.controls?.circuit === circuit[1].powered?.circuit,
        );
      const holder = controller?.position && cellIndex(controller.position, grid.width);
      if (circuit && holder !== undefined && places.has(holder)) {
        const [key] = circuit;
        writeClue(clue, text, `pattern.${patternId}`, undefined, undefined, clueStyle === "sign");
        protect(toRoom(clue));
        patterns.push({
          id: patternId,
          text,
          variant: "power",
          dependency: {
            id: `trace.${id}.${patternId}`,
            barrier: Number(key),
            holder,
            clue,
            method: "power",
          },
        });
      }
    }
  }

  for (const rule of traces.commonOnly ? [] : rules.events) {
    for (let n = 0; n < rule.count; n += 1) {
      const allowed = (room: FacilityRoom) => !rule.roles || rule.roles.includes(room.role);
      const room = rng
        .shuffle(rooms)
        .find(
          (room) =>
            !safeRooms.has(room.id) &&
            allowed(room) &&
            room.cells.some((cell) => open(cell) && places.has(cell)) &&
            (rule.kind !== "blackout" || power[room.zone] === false),
        );
      if (rule.kind === "looting") {
        const target = Object.values(entities)
          .filter(
            ({ container, inventory, position }) =>
              container &&
              position &&
              inventory?.items.length &&
              !!toRoom(cellIndex(position, grid.width)) &&
              allowed(toRoom(cellIndex(position, grid.width))!) &&
              inventory.items.every(
                ({ readable, access, staff }) => !readable && !access && !staff,
              ),
          )
          .sort(
            (a, b) =>
              graph.sections[toRoom(cellIndex(a.position!, grid.width))!.id]!.distance -
              graph.sections[toRoom(cellIndex(b.position!, grid.width))!.id]!.distance,
          )[0];
        if (target?.position) {
          const cell = cellIndex(target.position, grid.width);
          target.inventory!.items.length = 0;
          events.push({ kind: rule.kind, room: toRoom(cell)!.id, cell });
        }
      } else if (rule.kind === "barricade" && !rules.keepMainRouteClear) {
        const branch = branches.find(({ room }) => !safeRooms.has(room.id) && allowed(room));
        if (branch) {
          const cell = use(branch.room);
          if (cell !== undefined) {
            barricade(branch.room, branch.door);
            spawn(cell, storage("remains", [{ id: 0, templateId: materials.loot, count: 1 }]));
          }
        }
      } else if (room && rule.kind === "breach") {
        const wall = room.cells
          .flatMap((cell) => cardinalCells(grid, cell))
          .find(
            (cell) =>
              !occupied.has(cell) &&
              !doors[cell] &&
              !content.tiles[tiles[cell]!]?.passable &&
              // A locker or a terminal on this wall would be left standing in the open.
              !cardinalCells(grid, cell).some((other) => occupied.has(other) && byWall(other)) &&
              cardinalCells(grid, cell).some((other) => {
                const next = toRoom(other);
                return (
                  !!next && next.id !== room.id && !safeRooms.has(next.id) && places.has(other)
                );
              }),
          );
        if (wall !== undefined) {
          tiles[wall] = materials.debris;
          events.push({ kind: rule.kind, room: room.id, cell: wall });
        }
      } else if (room && rule.kind === "fire") {
        for (const cell of room.cells) {
          if (open(cell)) {
            tiles[cell] = materials.debris;
          }
        }
        for (const entity of Object.values(entities)) {
          if (
            entity.position &&
            room.cells.includes(cellIndex(entity.position, grid.width)) &&
            entity.object &&
            !entity.controls &&
            !entity.schematic
          ) {
            entities[entity.id] = {
              id: entity.id,
              position: entity.position,
              object: materials.wreckage,
              soot: true,
            };
          }
        }
        events.push({ kind: rule.kind, room: room.id });
      } else if (room && rule.kind === "nest") {
        events.push({ kind: rule.kind, room: room.id });
      } else if (room && rule.kind === "blackout") {
        events.push({ kind: rule.kind, room: room.id });
      }
    }
  }

  // Dependencies are checked against the final map with all their barriers closed.
  const reachable = access();
  for (const { dependency } of patterns) {
    // A safe is opened from a cell next to it.
    const within = (cell: number) =>
      reachable.has(cell) ||
      (blocked.has(cell) && cardinalCells(grid, cell).some((next) => reachable.has(next)));
    if (dependency && (!reachable.has(dependency.clue) || !within(dependency.holder))) {
      throw new Error(`Invalid trace dependency ${dependency.id}.`);
    }
  }
  const departure =
    traces.ending === "exit" && id === template.levels.at(-1)?.id
      ? [...reachable].reverse().find((cell) => open(cell) && !!toRoom(cell))
      : undefined;
  if (departure !== undefined) {
    occupied.add(departure);
  }
  return { scenes, events, patterns, fragments, ...(departure !== undefined && { departure }) };
}

function rngOffset(seed: string, id: string, length: number) {
  return new Rng(createRngState(deriveSeed(seed, id))).int(0, length - 1);
}
