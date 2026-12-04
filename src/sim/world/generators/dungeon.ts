import { placeTraces } from "./place-traces";
import { chebyshevDistance } from "../../core/geometry";
import { cellIndex, cellPoint } from "../../core/grid";
import type { TemplateId } from "../../core/ids";
import type { Rng } from "../../core/rng";
import type { ObjectId } from "../../script/types";
import type { ItemTemplateId } from "../../state/items";
import type { LocationState } from "../../state/state";
import type { TerminalId } from "../../terminal/types";
import type { GeneratorParams, LocationDefinition } from "../world";
import { furnishFacility } from "./room-content";
import type { FacilityGeneration } from "./room-content";
import type { RoomTemplate } from "./facility";
import { generateFacility } from "./facility";
import { generateMazeLayout, mazeDoors } from "./maze";
import { cardinalCells, reachableCells, sectionGraph } from "./sections";

interface Spawn {
  readonly weight: number;
  readonly cost: number;
  readonly minDepth?: number;
  readonly roles?: readonly string[];
  readonly zones?: readonly string[];
}

export interface GenerationTheme {
  readonly rooms?: readonly RoomTemplate[];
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

export function generateDungeon(
  definition: DungeonDefinition,
  theme: GenerationTheme,
  rng: Rng,
  furnishing?: FacilityGeneration,
) {
  const required = furnishing?.plan.traces?.scenes[definition.id]?.length ?? 0;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const generated = generateDungeonAttempt(definition, theme, rng, furnishing, attempt === 3);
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
) {
  const { source, entry, exits } = definition;
  const { width, floor, depth } = source;
  const anchors = [entry, ...exits.map(({ position }) => position)];
  const reserved = new Set(anchors.map((point) => cellIndex(point, width)));
  const layout =
    source.kind === "facility"
      ? generateFacility(source, anchors, theme.rooms ?? [], rng, !!furnishing)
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
  const spawn = (
    cell: number,
    entity: Omit<LocationState["entities"][number], "id" | "position">,
  ) => {
    const id = Object.keys(entities).length + 1;
    entities[id] = { ...entity, id, position: cellPoint(cell, width) };
    occupied.add(cell);
  };
  const item = (cell: number, templateId: ItemTemplateId, count: number) => {
    spawn(cell, { item: { id: Object.keys(entities).length + 1, templateId, count } });
  };
  const open = (cell: number) =>
    tiles[cell] === floor ||
    tiles[cell] === source.lamp ||
    tiles[cell] === theme.cache?.wall ||
    furnishing?.content.tiles[tiles[cell]!]?.passable === true ||
    doors[cell] !== undefined;
  const locks: { door: number; control: number }[] = [];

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
    const lockable = available.filter((cell) => !controls.includes(cell));
    if (source.code && controls[0] !== undefined && lockable[0] !== undefined) {
      const control = cellsInRoom(controls[0])[0]!.cell;
      const door = lockable[0];
      doors[door] = {
        ...doors[door]!,
        locked: true,
        codeLock: { codeKey: source.code.key, length: 4 },
      };
      spawn(control, { terminal: rng.pick(source.code.terminals) });
      locks.push({ door, control });
    }
    if (theme.lever && controls[1] !== undefined && lockable[1] !== undefined) {
      const control = cellsInRoom(controls[1])[0]!.cell;
      const door = lockable[1];
      doors[door] = { ...doors[door]!, locked: true, tag: theme.lever.doorTag };
      spawn(control, { object: theme.lever.id });
      locks.push({ door, control });
    }
    for (const { cell, marker } of markers) {
      if (occupied.has(cell)) {
        continue;
      }
      if (marker === "L" && source.lamp !== undefined) {
        tiles[cell] = source.lamp;
        occupied.add(cell);
      } else if (marker === "B" && theme.barrel && rng.chance(45)) {
        spawn(cell, { object: theme.barrel });
      } else if (marker === "T" && theme.terminal?.length && rng.chance(30)) {
        spawn(cell, { terminal: rng.pick(theme.terminal) });
      }
    }
  }
  let supplies = theme.supplies;
  if (source.kind === "facility" && theme.cache && supplies > 0) {
    // A blind pocket off the service passage, reachable only after breaching its wall.
    const y = entry.y + 2;
    const gate = cellIndex({ x: 3, y }, width);
    const pocket = gate + 1;
    if (
      !open(gate) &&
      !open(pocket) &&
      cardinalCells(source, pocket).every((cell) => !open(cell))
    ) {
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
    );
  const sceneCount = furnishing?.plan.traces?.scenes[definition.id]?.length ?? 0;
  if (
    furnished &&
    (furnishing?.planning || (!lastAttempt && furnished.sceneRooms.length < sceneCount))
  ) {
    return { tiles, doors, entities, graph, locks, ...furnished, danger: 0 };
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
  let dangerLeft = dangerBudget;
  const boss = theme.boss;
  if (boss && depth >= boss.minDepth && boss.cost <= dangerLeft) {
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
  while (lootCells.length > 0) {
    const options = theme.loot.filter(
      ({ cost, count, minDepth = 1, ammo: rounds, reserved }) =>
        !reserved && depth >= minDepth && (rounds ? count <= ammo : cost <= supplies),
    );
    if (options.length === 0) {
      break;
    }
    const loot = rng.weightedPick(options.map((value) => ({ value, weight: value.weight })));
    const cell =
      take(lootCells, (cell) => !!fits(loot, cell)) ??
      take(lootCells, (cell) => {
        const area = section(cell);
        return (
          area?.deadEnd === true ||
          (area?.role !== undefined && theme.lootRoles?.includes(area.role) === true)
        );
      }) ??
      take(lootCells, () => true);
    if (cell === undefined) {
      break;
    }
    item(cell, loot.id, loot.count);
    if (loot.ammo) {
      ammo -= loot.count;
    } else {
      supplies -= loot.cost;
    }
  }
  return { tiles, doors, entities, graph, locks, ...furnished, danger: dangerBudget - dangerLeft };
}
