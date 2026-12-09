import { createRngState, deriveSeed, Rng } from "../sim/core/rng";
import { generateLocation } from "../sim/world/generate-location";
import {
  appendOverworldSites,
  installOverworld,
  installOverworldExit,
} from "../sim/world/overworld";
import { generatedDungeons } from "../content/dungeons";
import { depot, depotContent, depotTools, depotWeapons } from "../content/depot";
import { lightTiles } from "../content/lighting";
import { basementExit, basementLocation, depotWorld, settlementFireRoom } from "../content/world";
import { warehouseGateTag } from "../content/security";
import { basementTags } from "../content/objects";
import { cellIndex, cellPoint, neighbors } from "../sim/core/grid";
import { chebyshevDistance } from "../sim/core/geometry";
import { initializeInventory, itemsNeeded } from "../sim/rules/items";
import { exitAt, tileAt } from "../sim/rules/terrain";
import { initializeActor } from "../sim/state/actor";
import type { Entity } from "../sim/state/state";
import type { LocationState } from "../sim/state/state";
import type { GameSnapshot } from "../sim/save/types";
import { buildLocation } from "../sim/world/build-location";
import type { LocationMap } from "../sim/world/build-location";
import { applyBusinessHours } from "../sim/world/schedule";
import { habitFlag } from "../sim/rules/habits";
import { terminalFlag } from "../sim/terminal/terminal";

export function addBasementToSave(snapshot: GameSnapshot): GameSnapshot {
  const { core, locations } = snapshot;
  const world = core.world;
  const wastes = world?.locations["location.wastes"];
  if (
    !world ||
    !Object.hasOwn(world.locations, depot.id) ||
    !wastes ||
    wastes.source.kind !== "map" ||
    Object.hasOwn(world.locations, basementLocation.id)
  ) {
    return snapshot;
  }
  const from = basementLocation.exits[0]!.destination;
  const { position } = basementExit;
  const map = locations.find(({ id }) => id === from);
  const occupied = wastes.exits.some(
    (exit) => exit.position.x === position.x && exit.position.y === position.y,
  );
  const cell = map && cellIndex(position, map.width);
  if (
    occupied ||
    (map &&
      (!tileAt(depotContent, map, position)?.passable || (cell !== undefined && map.exits?.[cell])))
  ) {
    return snapshot;
  }
  return {
    core: {
      ...core,
      world: {
        ...world,
        locations: {
          ...world.locations,
          [from]: { ...wastes, exits: [...wastes.exits, basementExit] },
          [basementLocation.id]: {
            ...structuredClone(basementLocation),
            revision: 0,
            generated: false,
          },
        },
      },
    },
    locations: locations.map((location) =>
      location === map && cell !== undefined
        ? { ...location, exits: { ...location.exits, [cell]: basementExit } }
        : location,
    ),
  };
}

const incomingNpcTemplates = new Set([
  "creature.companionFighter",
  "creature.companionTechnician",
  "creature.merchant",
  "creature.medic",
  "creature.scrapBuyer",
  "creature.contact",
  "creature.technician",
  "creature.settlementGuard",
  "creature.scrapGuard",
  "creature.witness",
  "creature.lodger",
]);

const protectedShops = {
  "creature.settlementGuard": "creature.merchant",
  "creature.scrapGuard": "creature.scrapBuyer",
} as const;

function addRooms(
  location: LocationState,
  entities: LocationState["entities"],
  oldMap: LocationMap,
  incoming: readonly NonNullable<LocationMap["doors"]>[number][],
  features: LocationMap["features"],
): Pick<LocationState, "tiles" | "doors"> {
  const original = buildLocation(oldMap);
  const tiles = location.tiles.slice();
  const doors = { ...location.doors };
  function unchanged(point: { x: number; y: number }): boolean {
    const index = cellIndex(point, location.width);
    return tiles[index] === original.tiles[index] && !doors[index];
  }
  const occupied = new Set(
    Object.values(entities).flatMap(({ actor, position }) =>
      actor && position ? [cellIndex(position, location.width)] : [],
    ),
  );
  const warehouse = incoming.some(({ tag }) => tag === warehouseGateTag);
  const shop = incoming.some(({ hours }) => hours);
  if (warehouse || shop) {
    const inside = ({ x, y }: { x: number; y: number }) =>
      (warehouse && x >= 27 && x <= 31 && y >= 2 && y <= 6) ||
      (shop && x >= 19 && x <= 24 && y >= 8 && y <= 13);
    const outside = Array.from(tiles.keys())
      .map((index) => cellPoint(index, location.width))
      .filter((point) => !inside(point) && tileAt(depotContent, location, point)?.passable);
    for (const entity of Object.values(entities)) {
      const from = entity.position;
      if (!entity.actor || !from || !inside(from)) {
        continue;
      }
      const to = outside
        .filter((point) => !occupied.has(cellIndex(point, location.width)))
        .sort((a, b) => chebyshevDistance(from, a) - chebyshevDistance(from, b))[0];
      if (to) {
        entities[entity.id] = { ...entity, position: to };
        occupied.delete(cellIndex(from, location.width));
        occupied.add(cellIndex(to, location.width));
      }
    }
  }
  for (const feature of features) {
    const index = cellIndex(feature, location.width);
    if (unchanged(feature) && !occupied.has(index)) {
      tiles[index] = feature.tile;
    }
  }
  for (const { position, ...door } of incoming) {
    const index = cellIndex(position, location.width);
    if (!unchanged(position)) {
      continue;
    }
    if (occupied.has(index)) {
      door.open = true;
      delete door.locked;
    }
    doors[index] = door;
    tiles[index] = door.open ? door.openTile : door.closedTile;
  }
  return { tiles, doors };
}

function addSettlementFireRoom(snapshot: GameSnapshot): GameSnapshot {
  const world = snapshot.core.world;
  const entry = world?.locations["location.settlement"];
  const { door, features } = settlementFireRoom;
  if (
    !world ||
    entry?.source.kind !== "map" ||
    entry.source.map.doors?.some(({ tag }) => tag === door.tag)
  ) {
    return snapshot;
  }
  const old = entry.source.map;
  const retiredFire = { x: 11, y: 9, tile: lightTiles.fire };
  const isRetiredFire = ({ x, y, tile }: LocationMap["features"][number]) =>
    x === retiredFire.x && y === retiredFire.y && tile === retiredFire.tile;
  const withoutRetiredFire = old.features.filter((feature) => !isRetiredFire(feature));
  const base = { ...old, features: withoutRetiredFire };
  const removed = old.features.length !== withoutRetiredFire.length;
  const restored = removed ? buildLocation(base) : undefined;
  const map = {
    ...base,
    features: [
      ...base.features.filter(
        (feature) => !features.some(({ x, y }) => feature.x === x && feature.y === y),
      ),
      ...features,
    ],
    doors: [...(old.doors ?? []), door],
  };
  return {
    core: {
      ...snapshot.core,
      world: {
        ...world,
        locations: { ...world.locations, [entry.id]: { ...entry, source: { kind: "map", map } } },
      },
    },
    locations: snapshot.locations.map((location) => {
      if (location.id !== entry.id) {
        return location;
      }
      const room = addRooms(location, location.entities, old, [door], features);
      const cell = cellIndex(retiredFire, location.width);
      if (restored && room.tiles[cell] === retiredFire.tile) {
        room.tiles[cell] = restored.tiles[cell]!;
      }
      return { ...location, ...room };
    }),
  };
}

function addDepotTools(snapshot: GameSnapshot): GameSnapshot {
  const { core, locations } = snapshot;
  const indexed = core.world?.locations;
  const entry = indexed?.[depot.id];
  if (!indexed || entry?.source.kind !== "map") {
    return snapshot;
  }
  const map = entry.source.map;
  const missing = [...depotTools, ...depotWeapons].filter(
    (tool) => !map.floorItems?.some(({ templateId }) => templateId === tool.templateId),
  );
  if (!missing.length || !Number.isSafeInteger(core.nextId + missing.length)) {
    return snapshot;
  }
  let nextId = core.nextId;
  const upgradedLocations = locations.map((location) => {
    if (location.id !== depot.id) {
      return location;
    }
    const entities = { ...location.entities };
    for (const { position, ...tool } of missing) {
      if (tileAt(depotContent, location, position)?.passable) {
        const id = nextId++;
        entities[id] = { id, position: { ...position }, item: { id, ...tool } };
      }
    }
    return { ...location, entities };
  });
  return {
    core: {
      ...core,
      nextId,
      world: {
        ...core.world,
        locations: {
          ...indexed,
          [depot.id]: {
            ...entry,
            source: {
              kind: "map",
              map: { ...map, floorItems: [...(map.floorItems ?? []), ...missing] },
            },
          },
        },
      },
    },
    locations: upgradedLocations,
  };
}

export function upgradeDepotSave(original: GameSnapshot): GameSnapshot {
  let snapshot = addDepotTools(addBasementToSave(original));
  if (!Object.hasOwn(snapshot.core.world?.locations ?? {}, depot.id)) {
    return snapshot;
  }

  const locations = snapshot.core.world!.locations;
  const breach = depotContent.tiles.findIndex(({ id }) => id === "tile.labBreach");
  const rubble = depotContent.tiles.findIndex(({ id }) => id === "tile.debris");
  for (const definition of depotWorld) {
    const old = locations[definition.id];
    if (!old) {
      continue;
    }
    const { breachedWall, ...entry } = old;
    const source =
      old.source.kind === "rooms" &&
      old.source.bedrock === undefined &&
      definition.source.kind === "rooms" &&
      definition.source.bedrock !== undefined
        ? { ...old.source, bedrock: definition.source.bedrock }
        : old.source;
    if (source === old.source && breachedWall === undefined) {
      continue;
    }
    const updated = { ...entry, source };
    const original =
      old.generated && source !== old.source
        ? generateLocation(
            updated,
            new Rng(
              createRngState(
                deriveSeed(snapshot.core.meta.worldSeed, "location", old.id, String(old.revision)),
              ),
            ),
          )
        : undefined;
    snapshot = {
      core: {
        ...snapshot.core,
        world: {
          ...snapshot.core.world!,
          locations: {
            ...snapshot.core.world!.locations,
            [old.id]: updated,
          },
        },
      },
      locations: snapshot.locations.map((map) => {
        if (map.id !== old.id) {
          return map;
        }
        const bedrock =
          source.kind === "rooms" && original?.width === map.width && original.height === map.height
            ? source.bedrock
            : undefined;
        return {
          ...map,
          tiles: map.tiles.map((tile, index) => {
            if (tile === breach) {
              return rubble;
            }
            if (
              bedrock !== undefined &&
              source.kind === "rooms" &&
              tile === source.wall &&
              original?.tiles[index] === bedrock
            ) {
              return bedrock;
            }
            return tile;
          }),
        };
      }),
    };
  }

  for (const definition of depotWorld) {
    if (
      (definition.id !== "location.settlement" &&
        definition.id !== "location.wastes" &&
        definition.id !== basementLocation.id) ||
      definition.source.kind !== "map"
    ) {
      continue;
    }
    const previous = snapshot.core.world?.locations[definition.id];
    if (previous?.source.kind !== "map") {
      continue;
    }
    const oldMap = previous.source.map;
    const blueprint = definition.source.map;
    const incomingTerminals = (blueprint.terminals ?? []).filter(
      ({ templateId }) => !oldMap.terminals?.some((entry) => entry.templateId === templateId),
    );
    const incomingDoors = (blueprint.doors ?? []).filter(
      (door) =>
        (door.codeLock || door.hours || door.tag === warehouseGateTag) &&
        !oldMap.doors?.some(({ tag }) => tag === door.tag),
    );
    const warehouse = incomingDoors.some(({ tag }) => tag === warehouseGateTag);
    const shop = incomingDoors.some(({ hours }) => hours);
    const incomingFeatures = blueprint.features.filter(
      ({ x, y }) =>
        (warehouse && x >= 27 && y <= 6) || (shop && x >= 19 && x <= 24 && y >= 8 && y <= 13),
    );
    const beds = (blueprint.objects ?? []).filter(
      ({ templateId }) =>
        templateId === "object.bed" &&
        !oldMap.objects?.some((entry) => entry.templateId === templateId),
    );
    const newZones = Object.fromEntries(
      Object.entries(blueprint.zones ?? {}).filter(
        ([name]) => !Object.hasOwn(oldMap.zones ?? {}, name),
      ),
    );
    const scheduleUpdates = (blueprint.actors ?? []).filter(
      (spawn) =>
        spawn.schedule &&
        !oldMap.actors?.some(({ id, schedule }) => id === spawn.id && schedule === spawn.schedule),
    );
    const incomingStock = warehouse
      ? (blueprint.floorItems ?? []).filter(({ position }) => position.x >= 28 && position.y < 6)
      : [];
    const securedAmbush = blueprint.triggers?.find(({ id }) => id === "basement.ambush");
    const upgradeAmbush =
      securedAmbush &&
      oldMap.triggers?.some((trigger) => trigger.id === securedAmbush.id && !trigger.if);
    const missing = (blueprint.actors ?? []).filter(
      ({ id, templateId }) =>
        incomingNpcTemplates.has(templateId) &&
        !oldMap.actors?.some(
          (actor) =>
            actor.templateId === templateId &&
            (!Object.hasOwn(protectedShops, templateId) || actor.id === id),
        ),
    );
    const relocateScrappers =
      definition.id === "location.wastes" &&
      snapshot.locations.some(
        (map) =>
          map.id === definition.id &&
          Object.values(map.entities).some(
            (actor) =>
              actor.templateId === "creature.scrapBuyer" && actor.faction === "faction.settlers",
          ),
      );
    if (
      !missing.length &&
      !relocateScrappers &&
      !incomingTerminals.length &&
      !incomingDoors.length &&
      !beds.length &&
      !scheduleUpdates.length &&
      !Object.keys(newZones).length &&
      !upgradeAmbush
    ) {
      continue;
    }
    let nextId = snapshot.core.nextId;
    const authored = [...(oldMap.actors ?? [])];
    for (const spawn of missing) {
      const old = authored.findIndex(({ id }) => id === spawn.id);
      if (old < 0) {
        authored.push(spawn);
      } else {
        authored[old] = spawn;
      }
    }
    for (const { id, schedule } of scheduleUpdates) {
      const index = authored.findIndex((spawn) => spawn.id === id);
      if (index >= 0) {
        authored[index] = { ...authored[index]!, schedule };
      }
    }
    const addedTriggers = (definition.source.map.triggers ?? []).filter(
      (trigger) => !oldMap.triggers?.some(({ id }) => id === trigger.id),
    );
    function upgradeTriggers(triggers: typeof oldMap.triggers) {
      return [
        ...(triggers ?? []).map((trigger) =>
          upgradeAmbush && trigger.id === securedAmbush.id && !trigger.if ? securedAmbush : trigger,
        ),
        ...addedTriggers,
      ];
    }
    const locations = snapshot.locations.map((location) => {
      if (location.id !== definition.id) {
        return location;
      }
      const entities = { ...location.entities };
      const layout = incomingDoors.length
        ? addRooms(location, entities, oldMap, incomingDoors, incomingFeatures)
        : {};
      for (const spawn of scheduleUpdates) {
        const peers = (blueprint.actors ?? []).filter(
          ({ templateId }) => templateId === spawn.templateId,
        );
        const index = peers.findIndex(({ id }) => id === spawn.id);
        const entity = Object.values(entities).filter(
          ({ templateId, actor }) => actor && templateId === spawn.templateId,
        )[index];
        if (entity) {
          entities[entity.id] = { ...entity, schedule: spawn.schedule };
        }
      }
      for (const { position, templateId } of beds) {
        if (
          Number.isSafeInteger(nextId + 1) &&
          tileAt(depotContent, location, position)?.passable
        ) {
          const id = nextId++;
          entities[id] = { id, position: { ...position }, object: templateId };
        }
      }
      for (const { position, templateId } of incomingTerminals) {
        if (
          !Number.isSafeInteger(nextId + 1) ||
          !tileAt(depotContent, location, position)?.passable
        ) {
          continue;
        }
        const id = nextId++;
        entities[id] = { id, position: { ...position }, terminal: templateId };
      }
      for (const { position, ...stock } of incomingStock) {
        if (
          Number.isSafeInteger(nextId + 1) &&
          tileAt(depotContent, location, position)?.passable
        ) {
          const id = nextId++;
          entities[id] = { id, position: { ...position }, item: { id, ...stock } };
        }
      }
      if (relocateScrappers) {
        for (const entity of Object.values(entities)) {
          if (
            entity.templateId === "creature.scrapBuyer" &&
            entity.faction === "faction.settlers"
          ) {
            entities[entity.id] = {
              ...entity,
              faction: depotContent.creatures["creature.scrapBuyer"].faction,
            };
          }
        }
      }
      for (const spawn of missing) {
        const occupied = Object.values(entities).flatMap(({ actor, position }) =>
          actor && position ? [position] : [],
        );
        const shop = protectedShops[spawn.templateId as keyof typeof protectedShops];
        const trader =
          shop &&
          Object.values(entities).find((entity) => entity.templateId === shop && entity.actor);
        const authoredShop =
          shop && blueprint.actors?.find(({ templateId }) => templateId === shop);
        if (shop && (!trader || !trader.position)) {
          continue;
        }
        const preferred =
          trader && trader.position && authoredShop
            ? {
                x: trader.position.x + spawn.position.x - authoredShop.position.x,
                y: trader.position.y + spawn.position.y - authoredShop.position.y,
              }
            : spawn.position;
        const point = [preferred, ...neighbors(location, preferred)].find(
          (candidate) =>
            tileAt(depotContent, location, candidate)?.passable &&
            !exitAt(location, candidate) &&
            !occupied.some(({ x, y }) => x === candidate.x && y === candidate.y),
        );
        const template =
          depotContent.creatures[spawn.templateId as keyof typeof depotContent.creatures];
        const stock = template && "startingItems" in template ? template.startingItems : [];
        const needed = stock.reduce((sum, spec) => sum + itemsNeeded(depotContent, spec), 1);
        if (!point || !Number.isSafeInteger(nextId + needed)) {
          continue;
        }
        const entity: Entity = {
          id: nextId++,
          position: { ...point },
          templateId: spawn.templateId,
          ...(spawn.schedule ? { schedule: spawn.schedule } : {}),
          ...(spawn.tag ? { tag: spawn.tag } : {}),
          actor: { nextActAt: snapshot.core.time },
        };
        initializeActor(depotContent, entity);
        initializeInventory(depotContent, entity, () => nextId++);
        entities[entity.id] = entity;
      }
      const updated = {
        ...location,
        ...layout,
        entities,
        ...(Object.keys(newZones).length ? { zones: { ...location.zones, ...newZones } } : {}),
        ...(addedTriggers.length || upgradeAmbush
          ? { triggers: upgradeTriggers(location.triggers) }
          : {}),
      };
      if (shop) {
        applyBusinessHours(updated, depotContent, snapshot.core.time);
      }
      return updated;
    });
    snapshot = {
      core: {
        ...snapshot.core,
        nextId,
        world: {
          ...snapshot.core.world!,
          locations: {
            ...snapshot.core.world!.locations,
            [definition.id]: {
              ...previous,
              source: {
                kind: "map",
                map: {
                  ...oldMap,
                  actors: authored,
                  ...(beds.length ? { objects: [...(oldMap.objects ?? []), ...beds] } : {}),
                  ...(Object.keys(newZones).length
                    ? { zones: { ...oldMap.zones, ...newZones } }
                    : {}),
                  ...(incomingDoors.length
                    ? { doors: [...(oldMap.doors ?? []), ...incomingDoors] }
                    : {}),
                  ...(incomingFeatures.length
                    ? { features: [...oldMap.features, ...incomingFeatures] }
                    : {}),
                  ...(incomingStock.length
                    ? { floorItems: [...(oldMap.floorItems ?? []), ...incomingStock] }
                    : {}),
                  ...(incomingTerminals.length
                    ? { terminals: [...(oldMap.terminals ?? []), ...incomingTerminals] }
                    : {}),
                  ...(addedTriggers.length || upgradeAmbush
                    ? { triggers: upgradeTriggers(oldMap.triggers) }
                    : {}),
                },
              },
            },
          },
        },
      },
      locations,
    };
  }
  return addOverworld(
    updateBasementGuard(
      updateHabitsContent(addLighting(addSettlementFireRoom(addBlastContent(snapshot)))),
    ),
  );
}

function addOverworld(snapshot: GameSnapshot): GameSnapshot {
  const oldWorld = snapshot.core.world;
  const rules = depotContent.overworld;
  if (
    !oldWorld ||
    rules.sites.some((site) => !("local" in site) && !oldWorld.locations[site.location])
  ) {
    return snapshot;
  }
  const world = { ...oldWorld, locations: { ...oldWorld.locations } };
  const incoming = generatedDungeons.filter(({ id }) => !world.locations[id]);
  for (const definition of incoming) {
    world.locations[definition.id] = {
      ...structuredClone(definition),
      generated: false,
      revision: 0,
    };
  }
  if (oldWorld.overworld) {
    const exits = appendOverworldSites(world, rules);
    if (!incoming.length && !exits.length) {
      return snapshot;
    }
    const locations = snapshot.locations.map((saved) =>
      saved.id === world.overworld && exits.length
        ? {
            ...saved,
            exits: {
              ...saved.exits,
              ...Object.fromEntries(
                exits.map((exit) => [cellIndex(exit.position, saved.width), exit]),
              ),
            },
          }
        : saved,
    );
    return { ...snapshot, core: { ...snapshot.core, world }, locations };
  }
  installOverworld(world, rules, snapshot.core.meta.worldSeed, depot.id);
  const locations = snapshot.locations.map((saved) => {
    const location = { ...saved, exits: { ...saved.exits } };
    installOverworldExit(world, location, depotContent);
    return location;
  });
  return { ...snapshot, core: { ...snapshot.core, world }, locations };
}

function updateBasementGuard(snapshot: GameSnapshot): GameSnapshot {
  const { world } = snapshot.core;
  const entry = world?.locations[basementLocation.id];
  if (
    !world ||
    !entry ||
    entry.source.kind !== "map" ||
    !entry.source.map.actors?.some(
      (entity) => entity.tag === basementTags.guard && entity.faction === undefined,
    )
  ) {
    return snapshot;
  }
  const faction = "faction.labSecurity" as const;
  const map = {
    ...entry.source.map,
    actors: entry.source.map.actors.map((actor) =>
      actor.tag === basementTags.guard ? { ...actor, faction } : actor,
    ),
  };
  const locations = snapshot.locations.map((location) => {
    if (location.id !== entry.id) {
      return location;
    }
    const guard = Object.values(location.entities).find(({ tag }) => tag === basementTags.guard);
    return guard
      ? { ...location, entities: { ...location.entities, [guard.id]: { ...guard, faction } } }
      : location;
  });
  const waiting = world.offstage?.[basementTags.guard];
  return {
    ...snapshot,
    locations,
    core: {
      ...snapshot.core,
      world: {
        ...world,
        locations: { ...world.locations, [entry.id]: { ...entry, source: { kind: "map", map } } },
        ...(waiting && {
          offstage: {
            ...world.offstage,
            [basementTags.guard]: { ...waiting, entity: { ...waiting.entity, faction } },
          },
        }),
      },
    },
  };
}

function updateHabitsContent(snapshot: GameSnapshot): GameSnapshot {
  const { world } = snapshot.core;
  if (!world) {
    return snapshot;
  }
  const index = { ...world.locations };
  let changed = false;
  for (const { id, source } of depotWorld) {
    const entry = index[id];
    if (
      !entry ||
      source.kind === "map" ||
      entry.source.kind !== source.kind ||
      !source.population.some((spawn) => "activity" in spawn) ||
      entry.source.population.some((spawn) => spawn.activity)
    ) {
      continue;
    }
    index[id] = { ...entry, source: { ...entry.source, population: source.population } };
    changed = true;
  }
  const flags = snapshot.core.flags;
  const cyborgHabit = habitFlag("creature.cyborg", "investigateNoise");
  const readAboutCyborgs =
    flags?.[terminalFlag("terminal.lab", "mail", "echo")] && !flags?.[cyborgHabit];
  return changed || readAboutCyborgs
    ? {
        ...snapshot,
        core: {
          ...snapshot.core,
          world: { ...world, locations: index },
          ...(readAboutCyborgs ? { flags: { ...flags, [cyborgHabit]: true } } : {}),
        },
      }
    : snapshot;
}

function addBlastContent(snapshot: GameSnapshot): GameSnapshot {
  const world = snapshot.core.world;
  const entry = world?.locations[basementLocation.id];
  const plan = basementLocation.source;
  if (!world || entry?.source.kind !== "map" || plan.kind !== "map") {
    return snapshot;
  }
  const old = entry.source.map;
  const latest = plan.map;
  const barrels = (latest.objects ?? []).filter(
    ({ templateId }) => templateId === "object.explosiveBarrel",
  );
  const lab = world.locations["location.lab.1"];
  const newLab = depotWorld.find(({ id }) => id === lab?.id);
  const newGrenadier =
    newLab?.source.kind === "rooms"
      ? newLab.source.population.find(({ templateId }) => templateId === "creature.grenadier")
      : undefined;
  const needsGrenadier =
    newGrenadier &&
    lab?.source.kind === "rooms" &&
    !lab.source.population.some(({ templateId }) => templateId === newGrenadier.templateId);
  const addBasement = !old.objects?.some(
    ({ templateId }) => templateId === "object.explosiveBarrel",
  );
  if (!addBasement && !needsGrenadier) {
    return snapshot;
  }
  const index = { ...world.locations };
  if (needsGrenadier && lab?.source.kind === "rooms") {
    index[lab.id] = {
      ...lab,
      source: { ...lab.source, population: [...lab.source.population, newGrenadier] },
    };
  }
  let nextId = snapshot.core.nextId;
  let locations = snapshot.locations;
  if (addBasement) {
    const stock = (latest.floorItems ?? []).filter(
      (item) =>
        !old.floorItems?.some(
          ({ position, templateId }) =>
            templateId === item.templateId && chebyshevDistance(position, item.position) === 0,
        ),
    );
    const upgraded: LocationMap = {
      ...old,
      areas: [
        ...old.areas,
        ...latest.areas.filter(
          (area) =>
            !old.areas.some(
              ({ x, y, width, height, tile }) =>
                x === area.x &&
                y === area.y &&
                width === area.width &&
                height === area.height &&
                tile === area.tile,
            ),
        ),
      ],
      features: [
        ...old.features.filter(({ x, y }) => x !== 18 || y !== 4),
        ...latest.features.filter(
          ({ x, y, tile }) =>
            !old.features.some(
              (feature) => feature.x === x && feature.y === y && feature.tile === tile,
            ),
        ),
      ],
      objects: [...(old.objects ?? []), ...barrels],
      floorItems: [...(old.floorItems ?? []), ...stock],
    };
    index[entry.id] = { ...entry, source: { kind: "map", map: upgraded } };
    const before = buildLocation(old);
    const after = buildLocation(upgraded);
    locations = locations.map((map) => {
      if (map.id !== entry.id || map.width !== before.width || map.height !== before.height) {
        return map;
      }
      const entities = { ...map.entities };
      const occupied = (point: { x: number; y: number }) =>
        Object.values(entities).some(
          (entity) => entity.position && chebyshevDistance(entity.position, point) === 0,
        );
      const tiles = map.tiles.slice();
      after.tiles.forEach((tile, cell) => {
        if (
          tile !== before.tiles[cell] &&
          before.tiles[cell] === tiles[cell] &&
          !occupied(cellPoint(cell, map.width))
        ) {
          tiles[cell] = tile;
        }
      });
      for (const spawn of barrels) {
        if (
          !occupied(spawn.position) &&
          depotContent.tiles[tiles[cellIndex(spawn.position, map.width)]!]?.passable
        ) {
          const entity = {
            id: nextId++,
            object: spawn.templateId,
            position: { ...spawn.position },
          };
          initializeActor(depotContent, entity);
          entities[entity.id] = entity;
        }
      }
      for (const spawn of stock) {
        if (depotContent.tiles[tiles[cellIndex(spawn.position, map.width)]!]?.passable) {
          const id = nextId++;
          entities[id] = {
            id,
            position: { ...spawn.position },
            item: { id, templateId: spawn.templateId, count: spawn.count },
          };
        }
      }
      return { ...map, tiles, entities };
    });
  }
  return { core: { ...snapshot.core, nextId, world: { ...world, locations: index } }, locations };
}

function addLighting(snapshot: GameSnapshot): GameSnapshot {
  const world = snapshot.core.world;
  if (!world) {
    return snapshot;
  }
  const index = { ...world.locations };
  let locations = snapshot.locations;
  let changed = false;
  for (const newest of depotWorld) {
    const old = index[newest.id];
    if (!old) {
      continue;
    }
    const mode = old.lighting ?? newest.lighting;
    const oldMap = old.source.kind === "map" ? old.source.map : undefined;
    const blueprint = newest.source.kind === "map" ? newest.source.map : undefined;
    const legacyCeilingLamp = ({ x, y, tile }: LocationMap["features"][number]) =>
      tile === lightTiles.whiteLamp &&
      !blueprint?.features.some(
        (feature) => feature.x === x && feature.y === y && feature.tile === tile,
      );
    const removedLamps = oldMap?.features.filter(legacyCeilingLamp) ?? [];
    const removeGeneratedLamps =
      old.source.kind === "rooms" &&
      old.source.lamp === lightTiles.whiteLamp &&
      newest.source.kind === "rooms" &&
      newest.source.lamp === undefined;
    const lamp =
      old.source.kind === "rooms" && old.source.lamp === undefined && newest.source.kind === "rooms"
        ? newest.source.lamp
        : undefined;
    const lamps =
      blueprint?.features.filter((entry) => {
        const tile = depotContent.tiles[entry.tile];
        return (
          tile &&
          "light" in tile &&
          !oldMap?.features.some(
            ({ x, y, tile }) => x === entry.x && y === entry.y && tile === entry.tile,
          )
        );
      }) ?? [];
    const carriers =
      blueprint?.actors?.filter(
        (spawn) =>
          spawn.lightSource &&
          !oldMap?.actors?.some(({ id, lightSource }) => id === spawn.id && lightSource),
      ) ?? [];
    if (
      mode === old.lighting &&
      !lamps.length &&
      !carriers.length &&
      lamp === undefined &&
      !removedLamps.length &&
      !removeGeneratedLamps
    ) {
      continue;
    }
    changed = true;
    const original = oldMap && lamps.length ? buildLocation(oldMap) : undefined;
    const authored = oldMap && {
      ...oldMap,
      ...(mode ? { lighting: mode } : {}),
      features: [...oldMap.features.filter((feature) => !legacyCeilingLamp(feature)), ...lamps],
      actors: oldMap.actors?.map((spawn) => {
        const lightSource = carriers.find(({ id }) => id === spawn.id)?.lightSource;
        return lightSource ? { ...spawn, lightSource } : spawn;
      }),
    };
    const source = authored
      ? { kind: "map" as const, map: authored }
      : (lamp !== undefined || removeGeneratedLamps) && old.source.kind === "rooms"
        ? { ...old.source, lamp: removeGeneratedLamps ? undefined : lamp }
        : old.source;
    index[old.id] = {
      ...old,
      ...(mode ? { lighting: mode } : {}),
      source,
    };
    locations = locations.map((map) => {
      if (map.id !== old.id) {
        return map;
      }
      const tiles = map.tiles.slice();
      const rememberedTiles = map.rememberedTiles?.slice();
      const resolved = authored && removedLamps.length ? buildLocation(authored) : undefined;
      if (removedLamps.length || removeGeneratedLamps) {
        tiles.forEach((tile, cell) => {
          const replacement =
            resolved?.tiles[cell] ?? (source.kind === "rooms" ? source.floor : undefined);
          if (replacement === undefined) {
            return;
          }
          if (tile === lightTiles.whiteLamp) {
            tiles[cell] = replacement;
          }
          if (rememberedTiles?.[cell] === lightTiles.whiteLamp) {
            rememberedTiles[cell] = replacement;
          }
        });
      }
      for (const feature of lamps) {
        const index = cellIndex(feature, map.width);
        if (tiles[index] === original?.tiles[index]) {
          tiles[index] = feature.tile;
        }
      }
      if (lamp !== undefined && source.kind === "rooms") {
        const seed = deriveSeed(
          snapshot.core.meta.worldSeed,
          "location",
          old.id,
          String(old.revision),
        );
        const generated = generateLocation(index[old.id]!, new Rng(createRngState(seed)));
        if (generated.width === map.width && generated.height === map.height) {
          generated.tiles.forEach((tile, cell) => {
            if (tile === lamp && tiles[cell] === source.floor) {
              tiles[cell] = lamp;
            }
          });
        }
      }
      const entities = { ...map.entities };
      for (const spawn of carriers) {
        const entity = Object.values(entities).find(
          ({ templateId, actor, lightSource }) =>
            actor && !lightSource && templateId === spawn.templateId,
        );
        if (entity) {
          entities[entity.id] = { ...entity, lightSource: spawn.lightSource };
        }
      }
      return {
        ...map,
        ...(mode && !map.lighting ? { lighting: mode } : {}),
        tiles,
        entities,
        ...(rememberedTiles ? { rememberedTiles } : {}),
      };
    });
  }
  return changed
    ? { core: { ...snapshot.core, world: { ...world, locations: index } }, locations }
    : snapshot;
}
