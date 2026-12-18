import { cellIndex, neighbors } from "../../core/grid";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import { jobAllowsBadge } from "../../rules/badge";
import type { LocationState } from "../../state/state";
import { isRoomLightCircuit, MAIN_CIRCUIT, type FacilityMap } from "../facility";
import type { DungeonDefinition, GenerationTheme } from "./dungeon";
import type { dungeonRoute } from "./dungeon-route";
import type { FacilityGeneration } from "./room-content";
import type { SectionGraph } from "./sections";

// Only seal leaf rooms. No existing route, control, clue or other reader may rely on visiting one.
export function placeBadgeLocks(
  definition: DungeonDefinition,
  config: NonNullable<GenerationTheme["badgeLocks"]>,
  { plan, content, template }: FacilityGeneration,
  map: FacilityMap,
  graph: SectionGraph,
  doors: NonNullable<LocationState["doors"]>,
  entities: LocationState["entities"],
  tiles: Uint16Array,
  route: ReturnType<typeof dungeonRoute>,
  controls: readonly number[],
  free: readonly number[],
) {
  const { id, source } = definition;
  const staff = plan.traces?.staff.filter((person) => {
    const role = map.rooms[person.work.room]?.role;
    return person.work.level === id && role && jobAllowsBadge(template, person.job, role);
  });
  const badge = content.traces?.materials.badge;
  const rewards = new Map<number, (typeof config.rewards)[number]>();
  if (!staff?.length || !badge || !config.rewards.length) {
    return rewards;
  }
  const rng = new Rng(createRngState(deriveSeed(plan.levels[id]!.seed, "badge locks")));
  const count = rng.int(1, 2);
  const reserved = new Set([
    ...route.path,
    ...controls,
    ...definition.exits.map((exit) => cellIndex(exit.position, source.width)),
  ]);
  for (const { dependency } of map.traces?.patterns ?? []) {
    if (dependency) {
      reserved.add(dependency.clue);
      reserved.add(dependency.holder);
    }
  }
  const entries = Object.values(entities).flatMap((entity) => {
    if (!entity.position) {
      return [];
    }
    const cell = cellIndex(entity.position, source.width);
    if (
      (entity.controls && !isRoomLightCircuit(entity.controls.circuit)) ||
      entity.schematic ||
      doors[cell]
    ) {
      reserved.add(cell);
    }
    // Moving carriers may leave the floor. Guarantee a stationary, searchable copy.
    if (entity.actor || route.distance[cell]! < 0) {
      return [];
    }
    const items = entity.item
      ? [entity.item]
      : entity.container
        ? (entity.inventory?.items ?? [])
        : [];
    return items.flatMap((item) => {
      if (item.templateId !== badge || item.staff?.facility !== plan.id) {
        return [];
      }
      const person = staff.find((person) => person.id === item.staff!.id);
      return person ? [{ item, cell, room: person.work.room }] : [];
    });
  });
  const rooms = rng.shuffle(
    map.rooms.filter((room) => {
      const door = doors[room.doors[0]!];
      return (
        config.roles.includes(room.role) &&
        room.doors.length === 1 &&
        door &&
        !door.locked &&
        !door.tag &&
        !door.codeLock &&
        !door.gate &&
        !door.access &&
        !door.interaction &&
        !door.hours &&
        door.powered?.circuit !== MAIN_CIRCUIT &&
        graph.sections[room.id]?.deadEnd &&
        route.roomDistance[room.id]! > 0 &&
        !reserved.has(room.doors[0]!) &&
        !room.cells.some((cell) => reserved.has(cell)) &&
        free.some((cell) => graph.byCell[cell] === room.id && route.distance[cell]! > 0)
      );
    }),
  );
  const protectedRooms = new Set<number>();
  for (const room of rooms) {
    if (protectedRooms.has(room.id)) {
      continue;
    }
    const cell = room.doors[0]!;
    const keys = entries.filter(
      (entry) =>
        entry.room === room.id &&
        entry.cell !== cell &&
        graph.byCell[entry.cell] !== room.id &&
        !rewards.has(graph.byCell[entry.cell]!),
    );
    if (!keys.length) {
      continue;
    }
    // The incident can punch an opening after the section graph was built.
    // Check the final perimeter, including diagonal steps and other openable doors.
    const exposed = graph.sections[room.id]!.cells.some((point) => {
      const here = cellIndex(point, source.width);
      if (doors[here] || !content.tiles[tiles[here]!]?.passable) {
        return false;
      }
      return neighbors(source, point).some((next) => {
        const edge = cellIndex(next, source.width);
        return (
          edge !== cell &&
          (doors[edge] || (graph.byCell[edge] !== room.id && content.tiles[tiles[edge]!]?.passable))
        );
      });
    });
    if (exposed) {
      continue;
    }
    const key = rng.pick(keys);
    key.item.protectedBadge = true;
    protectedRooms.add(graph.byCell[key.cell]!);
    const door = doors[cell]!;
    door.locked = true;
    door.open = false;
    door.badgeLock = { room: room.id };
    tiles[cell] = door.closedTile;
    // The side trip includes finding the selected badge and the reader itself.
    const detour = config.bonus + route.distance[key.cell]!;
    route.roomDistance[room.id]! += detour;
    for (const inside of room.cells) {
      if (route.distance[inside]! > 0) {
        route.distance[inside]! += detour;
        route.maximum = Math.max(route.maximum, route.distance[inside]!);
      }
    }
    rewards.set(room.id, rng.pick(config.rewards));
    if (rewards.size === count) {
      break;
    }
  }
  return rewards;
}
