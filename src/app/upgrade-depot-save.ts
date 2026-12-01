import { depot, depotContent } from "../content/depot";
import { basementExit, basementLocation, depotWorld } from "../content/world";
import { cellIndex, neighbors } from "../sim/core/grid";
import { exitAt, tileAt } from "../sim/rules/terrain";
import { initializeActor } from "../sim/state/actor";
import type { Entity } from "../sim/state/state";
import type { GameSnapshot } from "../sim/save/types";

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

export function upgradeDepotSave(original: GameSnapshot): GameSnapshot {
  let snapshot = addBasementToSave(original);
  if (!Object.hasOwn(snapshot.core.world?.locations ?? {}, depot.id)) {
    return snapshot;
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
    const missing = (definition.source.map.actors ?? []).filter(
      ({ templateId }) =>
        (templateId === "creature.merchant" ||
          templateId === "creature.medic" ||
          templateId === "creature.scrapBuyer" ||
          templateId === "creature.contact" ||
          templateId === "creature.technician") &&
        !oldMap.actors?.some((actor) => actor.templateId === templateId),
    );
    if (!missing.length) {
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
    const addedTriggers = (definition.source.map.triggers ?? []).filter(
      (trigger) => !oldMap.triggers?.some(({ id }) => id === trigger.id),
    );
    const locations = snapshot.locations.map((location) => {
      if (location.id !== definition.id) {
        return location;
      }
      const entities = { ...location.entities };
      for (const spawn of missing) {
        const occupied = Object.values(entities).flatMap(({ actor, position }) =>
          actor && position ? [position] : [],
        );
        const point = [spawn.position, ...neighbors(location, spawn.position)].find(
          (candidate) =>
            tileAt(depotContent, location, candidate)?.passable &&
            !exitAt(location, candidate) &&
            !occupied.some(({ x, y }) => x === candidate.x && y === candidate.y),
        );
        if (!point || !Number.isSafeInteger(nextId + 1)) {
          continue;
        }
        const entity: Entity = {
          id: nextId++,
          position: { ...point },
          templateId: spawn.templateId,
          ...(spawn.tag ? { tag: spawn.tag } : {}),
          actor: { nextActAt: snapshot.core.time },
        };
        initializeActor(depotContent, entity);
        entities[entity.id] = entity;
      }
      return {
        ...location,
        entities,
        ...(addedTriggers.length
          ? { triggers: [...(location.triggers ?? []), ...addedTriggers] }
          : {}),
      };
    });
    snapshot = {
      core: {
        ...snapshot.core,
        nextId,
        world: {
          locations: {
            ...snapshot.core.world!.locations,
            [definition.id]: {
              ...previous,
              source: {
                kind: "map",
                map: {
                  ...oldMap,
                  actors: authored,
                  ...(addedTriggers.length
                    ? { triggers: [...(oldMap.triggers ?? []), ...addedTriggers] }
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
  return snapshot;
}
