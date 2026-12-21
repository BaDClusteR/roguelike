import { numberPdas, wearPdas } from "./pda";
import { staffBadges } from "./staff-badges";
import { assignStaff } from "./generators/place-traces";
import { planTraces } from "./traces";
import type { WorldTraces } from "./traces";
import type { FacilityTemplate } from "./facility";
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
import { facilityLayout, facilityLift, facilityTemplate, planFacility } from "./facility";
import { planIncident } from "./generators/incident-plan";
import { ageFurniture, layForgottenMines, ageWeapons, yearsAbandoned } from "./aging";
import type { FacilityPlan } from "./facility";
import { fitRooms } from "./generators/fit-rooms";
import { furnishFacility } from "./generators/room-content";
import type { FacilityGeneration } from "./generators/room-content";
import { sectionGraph } from "./generators/sections";
import { generateDungeon, isDungeonDefinition } from "./generators/dungeon";
import type { LocationDefinition } from "./world";

export function generateLocation(
  definition: LocationDefinition,
  rng: Rng,
  content?: ContentRegistry,
  furnishing?: FacilityGeneration,
): LocationState {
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
  if (isDungeonDefinition(definition)) {
    const theme = content?.generationThemes?.[definition.source.theme];
    if (!theme) {
      throw new Error(`Unknown generation theme for ${id}.`);
    }
    const { tiles, doors, entities, facility, power, corpses, blood, soot } = generateDungeon(
      definition,
      theme,
      rng,
      furnishing,
    );
    return {
      id,
      width,
      height,
      tiles,
      doors,
      entities,
      explored: new Uint8Array(tiles.length),
      ...(corpses?.length && {
        corpses: Object.fromEntries(corpses.map((corpse, index) => [index, corpse])),
      }),
      ...(blood && { blood }),
      ...(soot && { soot }),
      ...(facility ? { facility, power } : {}),
    };
  }
  if (source.kind !== "rooms" && source.kind !== "caves") {
    throw new Error(`Unknown generator for ${id}.`);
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
  const graph =
    furnishing &&
    sectionGraph(
      source,
      (cell) => tiles[cell] === floor,
      new Set(),
      new Int32Array(tiles.length).fill(-1),
      [],
      entry,
      exits.find(({ kind }) => kind === "down")?.position,
    );
  const enriched =
    graph &&
    furnishFacility(
      definition,
      furnishing,
      graph,
      tiles,
      {},
      entities,
      new Set(anchors.map((point) => cellIndex(point, width))),
      (cell, entity) => {
        const id = idSequence++;
        entities[id] = { ...entity, id, position: cellPoint(cell, width) };
      },
      floor,
    );
  return {
    ...(enriched && { facility: enriched.facility, power: enriched.power }),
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

export function prepareFacilityPlan(
  content: ContentRegistry,
  template: FacilityTemplate,
  seed: string,
  definitions: readonly LocationDefinition[],
  world: WorldTraces | undefined,
  legacy: readonly string[] = [],
  prior?: FacilityPlan,
): FacilityPlan {
  template = facilityLayout(content, template, definitions);
  const base = prior ?? planFacility(template, seed, legacy);
  if (base.traces) {
    return base;
  }
  const traces = planTraces(content, template, seed, world);
  if (!traces) {
    return base;
  }
  const plan = { ...base, traces };
  const previews =
    world && template.traces?.staff?.length
      ? template.levels.flatMap(({ id }) => {
          const definition = definitions.find((item) => item.id === id);
          if (!definition || !isDungeonDefinition(definition) || plan.legacy.includes(id)) {
            return [];
          }
          const rng = new Rng(createRngState(deriveSeed(seed, "location", id, "0")));
          const lift = facilityLift(template, plan, definition, content);
          const effective = lift
            ? { ...definition, exits: [...definition.exits, lift] }
            : definition;
          return [
            {
              ...generateLocation(effective, rng, content, {
                template,
                plan,
                content,
                planning: true,
              }),
              amenities:
                definition.source.kind === "facility"
                  ? content.generationThemes?.[definition.source.theme]?.laboratoryAmenities
                  : undefined,
              aftermath: content.generationThemes?.[definition.source.theme]?.containmentAftermath,
            },
          ];
        })
      : [];
  const staff = assignStaff(content, template, traces, previews);
  const incident = planIncident(
    content,
    traces.seed,
    staff,
    template.traces?.staff ?? [],
    previews,
  );
  const roster = { ...traces, staff, ...(incident && { incident }) };
  if (staff.length) {
    staffBadges(roster, content, seed, template);
  }
  return { ...plan, traces: roster };
}

export function prepareLocation(
  definition: LocationDefinition,
  content: ContentRegistry,
  seed: string,
  revision: number,
  firstId: number,
  registeredNpcs?: Readonly<Record<string, unknown>>,
  savedPlan?: FacilityPlan,
  sites: readonly LocationDefinition[] = [definition],
): { location: LocationState; nextId: number } {
  const rng = new Rng(
    createRngState(deriveSeed(seed, "location", definition.id, String(revision))),
  );
  const baseTemplate = facilityTemplate(content, definition.id);
  const template = baseTemplate && facilityLayout(content, baseTemplate, [definition]);
  const plan = template && (savedPlan ?? planFacility(template, seed));
  const lift = template && plan && facilityLift(template, plan, definition, content);
  const effective = lift ? { ...definition, exits: [...definition.exits, lift] } : definition;
  const location = generateLocation(
    effective,
    rng,
    content,
    template && plan ? { template, plan, content } : undefined,
  );
  installExits(location, effective, content);
  const level = plan?.levels[definition.id];
  if (level && effective.source.kind !== "map") {
    fitRooms(content, location, effective.source.floor, level.seed);
  }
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
    if (original.inventory) {
      const itemIds = new Map<number, number>();
      entity.inventory = {
        items: original.inventory.items.map((item) => {
          const id = allocate();
          itemIds.set(item.id, id);
          return { ...item, id };
        }),
      };
      if (original.equipment) {
        entity.equipment = { ...original.equipment };
        for (const slot of Object.keys(original.equipment) as (keyof typeof original.equipment)[]) {
          const item = original.equipment[slot];
          const id = item === undefined ? undefined : itemIds.get(item);
          if (id === undefined) {
            delete entity.equipment[slot];
          } else {
            entity.equipment[slot] = id;
          }
        }
      }
    }
    initializeActor(content, entity);
    initializeInventory(content, entity, allocate);
    entities[id] = entity;
  }
  location.entities = entities;
  if (location.corpses) {
    location.corpses = Object.fromEntries(
      Object.values(location.corpses).map((corpse) => [allocate(), corpse]),
    );
  }
  numberPdas(content, seed, location, sites);
  wearPdas(content, seed, location);
  const years = yearsAbandoned(content, plan?.traces);
  if (years !== undefined) {
    ageFurniture(content, seed, location, years);
    layForgottenMines(content, seed, location, years, allocate);
  }
  ageWeapons(content, seed, location, years, definition.source.kind !== "map");
  return { location, nextId };
}
