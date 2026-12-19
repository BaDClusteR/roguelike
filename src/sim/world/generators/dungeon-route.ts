import { standsInWay } from "../../rules/terrain";
import { cellIndex } from "../../core/grid";
import type { Entity } from "../../state/state";
import type { Door } from "../world";
import { MAIN_CIRCUIT, type FacilityMap } from "../facility";
import type { DungeonDefinition, GenerationTheme } from "./dungeon";
import type { FacilityGeneration } from "./room-content";
import { measureRoute, RETURN_VISIT } from "./route";
import { cardinalCells, type SectionGraph } from "./sections";

interface Layout {
  graph: SectionGraph;
  definition: DungeonDefinition;
  theme: GenerationTheme;
  tiles: Uint16Array;
  doors: Record<number, Door>;
  entities: Record<number, Entity>;
  locks: readonly { door: number; control: number }[];
  furnishing?: FacilityGeneration;
  facility?: FacilityMap;
  power?: Record<string, boolean>;
}

export function dungeonRoute({
  graph,
  definition,
  theme,
  tiles,
  doors,
  entities,
  locks,
  furnishing,
  facility,
  power,
}: Layout) {
  const { source, entry, exits } = definition;
  const { width } = source;
  const content = furnishing?.content;
  const walkable = Uint8Array.from(tiles, (tile, cell) =>
    Number(
      !!doors[cell] ||
        tile === source.floor ||
        tile === source.lamp ||
        content?.tiles[tile]?.passable,
    ),
  );
  const controls = new Map<string, number>();
  const consumers = new Map<number, string>();
  const fixtures = new Set<number>();
  for (const entity of Object.values(entities)) {
    if (!entity.position) {
      continue;
    }
    const cell = cellIndex(entity.position, width);
    if (entity.controls) {
      controls.set(entity.controls.circuit, cell);
    }
    if (entity.powered) {
      consumers.set(cell, entity.powered.circuit);
    }
    if (
      entity.terminal ||
      (entity.object && entity.object === theme.barrel) ||
      standsInWay(content, entity.object)
    ) {
      walkable[cell] = 0;
    }
    if (!walkable[cell] && (entity.terminal || entity.container)) {
      fixtures.add(cell);
    }
  }
  const holders = new Map(locks.map(({ door, control }) => [door, control]));
  for (const { dependency } of facility?.traces?.patterns ?? []) {
    if (dependency && dependency.method !== "power") {
      holders.set(dependency.barrier, dependency.holder);
    }
  }
  const powerKeys = (circuit?: string) => {
    if (!circuit || power?.[circuit]) {
      return [];
    }
    const control = controls.get(circuit);
    return [control ?? (circuit === MAIN_CIRCUIT ? RETURN_VISIT : -1)];
  };
  const gates = new Map<number, number[]>();
  const dependencies = new Map<number, number[]>();
  for (const [cell, circuit] of consumers) {
    dependencies.set(cell, powerKeys(circuit));
  }
  for (const [id, door] of Object.entries(doors)) {
    if (door.open) {
      continue;
    }
    const cell = Number(id);
    const keys = powerKeys(door.powered?.circuit);
    if (door.locked) {
      keys.push(holders.get(cell) ?? -1);
    }
    if (keys.length) {
      gates.set(cell, keys);
    }
  }
  const down = exits.find((exit) => exit.kind === "down");
  const departure = facility?.traces?.departure;
  const exit = down ?? exits.find((exit) => exit.kind === "lift" && controls.has(MAIN_CIRCUIT));
  const finish = down
    ? cellIndex(down.position, width)
    : (departure ?? (exit && cellIndex(exit.position, width)));
  const needs = powerKeys(!down && departure !== undefined ? MAIN_CIRCUIT : exit?.powered?.circuit);
  const result = measureRoute(
    source,
    walkable,
    cellIndex(entry, width),
    finish,
    gates,
    dependencies,
    needs,
  );
  // A locker has no walkable tile of its own. Use the closest place to search it.
  for (const cell of fixtures) {
    if (result.distance[cell] === 0) {
      continue;
    }
    let best = -1;
    for (const next of cardinalCells(source, cell)) {
      const cost = result.distance[next]!;
      if (
        walkable[next] &&
        cost !== -1 &&
        (best === -1 || (cost >= 0 && (best < 0 || cost + 1 < best)))
      ) {
        best = cost === RETURN_VISIT ? cost : cost + 1;
      }
    }
    result.distance[cell] = best;
  }
  const roomDistance = graph.sections.map((section) => {
    let closest = -1;
    for (const point of section.cells) {
      const cell = cellIndex(point, width);
      const cost = result.distance[cell]!;
      if (!walkable[cell] || doors[cell] || cost === -1) {
        continue;
      }
      if (closest === -1 || (cost >= 0 && (closest < 0 || cost < closest))) {
        closest = cost;
      }
    }
    return closest;
  });
  const maximum = result.distance.reduce((max, distance) => Math.max(max, distance), 0);
  return { ...result, roomDistance, maximum };
}
