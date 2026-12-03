import { chebyshevDistance } from "../core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../core/grid";
import { createRngState, deriveSeed, Rng } from "../core/rng";
import { initializeActor } from "../state/actor";
import { initializeInventory } from "../rules/items";
import { tileAt } from "../rules/terrain";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { buildLocation } from "./build-location";
import { generateCaves } from "./generators/caves";
import { generateRooms } from "./generators/rooms";
import type { LocationDefinition } from "./world";

export function generateLocation(definition: LocationDefinition, rng: Rng): LocationState {
  const { source, id, entry, exits } = definition;
  if (source.kind === "map") {
    return buildLocation(source.map);
  }
  const { width, height, floor } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 24 || height < 24) {
    throw new RangeError(`Invalid map size in ${id}.`);
  }
  const anchors = [entry, ...exits.map(({ position }) => position)];
  if (anchors.some((point) => !isInBounds(source, point))) {
    throw new RangeError(`Invalid transition position in ${id}.`);
  }
  const terrain =
    source.kind === "caves"
      ? { tiles: generateCaves(source, anchors, rng), centers: [] }
      : generateRooms(source, anchors, rng);
  const { tiles, centers, ...fixtures } = terrain;
  const entities: LocationState["entities"] = {};
  const cells = rng.shuffle(
    Array.from(tiles.entries()).flatMap(([index, tile]) => {
      const point = cellPoint(index, width);
      return tile === floor && anchors.every((anchor) => chebyshevDistance(point, anchor) > 3)
        ? [point]
        : [];
    }),
  );
  let idSequence = 1;
  for (const { templateId, count, activity, cluster } of source.population) {
    const anchor = cluster ? cells.at(-1) : undefined;
    for (let i = 0; i < count && cells.length > 0; i += 1) {
      const id = idSequence++;
      const position = anchor
        ? cells.reduce((nearest, point) =>
            chebyshevDistance(anchor, point) < chebyshevDistance(anchor, nearest) ? point : nearest,
          )
        : cells.at(-1)!;
      cells.splice(cells.indexOf(position), 1);
      entities[id] = {
        id,
        position,
        templateId,
        actor: { nextActAt: 0 },
        ...(activity ? { activity } : {}),
      };
    }
  }
  if (source.lamp !== undefined) {
    for (const point of centers) {
      const index = cellIndex(point, width);
      if (
        tiles[index] === floor &&
        !anchors.some((anchor) => chebyshevDistance(point, anchor) === 0)
      ) {
        tiles[index] = source.lamp;
      }
    }
  }
  return {
    id,
    width,
    height,
    tiles,
    ...fixtures,
    explored: new Uint8Array(tiles.length),
    entities,
  };
}

export function installExits(
  location: LocationState,
  definition: LocationDefinition,
  content: ContentRegistry,
): void {
  if (location.id !== definition.id || !tileAt(content, location, definition.entry)?.passable) {
    throw new Error(`Invalid entry for ${definition.id}.`);
  }
  const exits: NonNullable<LocationState["exits"]> = {};
  for (const exit of definition.exits) {
    const index = cellIndex(exit.position, location.width);
    if (exits[index] || !tileAt(content, location, exit.position)?.passable) {
      throw new Error(`Invalid exit in ${definition.id}.`);
    }
    exits[index] = structuredClone(exit);
  }
  location.exits = exits;
  if (definition.lighting) {
    location.lighting = definition.lighting;
  }
}

export function prepareLocation(
  definition: LocationDefinition,
  content: ContentRegistry,
  seed: string,
  revision: number,
  firstId: number,
  registeredNpcs?: Readonly<Record<string, unknown>>,
): { location: LocationState; nextId: number } {
  const rng = new Rng(
    createRngState(deriveSeed(seed, "location", definition.id, String(revision))),
  );
  const location = generateLocation(definition, rng);
  installExits(location, definition, content);
  let nextId = firstId;
  const allocate = () => {
    if (!Number.isSafeInteger(nextId + 1)) {
      throw new RangeError("Location exceeds the safe ID range.");
    }
    return nextId++;
  };
  const entities: LocationState["entities"] = {};
  for (const original of Object.values(location.entities)) {
    if (original.actor && original.tag && Object.hasOwn(registeredNpcs ?? {}, original.tag)) {
      continue;
    }
    if (
      !original.position ||
      !isInBounds(location, original.position) ||
      (original.actor && !tileAt(content, location, original.position)?.passable)
    ) {
      throw new RangeError(`Invalid entity position in ${definition.id}.`);
    }
    const id = allocate();
    const entity = { ...original, id };
    if (entity.item) {
      entity.item = { ...entity.item, id };
    }
    initializeActor(content, entity);
    initializeInventory(content, entity, allocate);
    entities[id] = entity;
  }
  location.entities = entities;
  return { location, nextId };
}
