import { isInBounds } from "../core/grid";
import type { EntityId } from "../core/ids";
import { createRngState } from "../core/rng";
import { initializeInventory, itemSlot, itemsNeeded } from "../rules/items";
import type { ContentRegistry } from "../templates";
import { initializeActor } from "./actor";
import { EQUIP_SLOTS } from "./items";
import type { ItemInstance } from "./items";
import type { Entity, GameView, LocationState } from "./state";
import { isAttribute } from "./progression";
import { levelFor, skillPointsAt } from "../rules/progression";

export interface GameStart {
  readonly location: LocationState;
  readonly playerId: EntityId;
}

export function createState(content: ContentRegistry, seed: string, start: GameStart): GameView {
  const progression = content.progression;
  if (
    progression &&
    (progression.thresholds[0] !== 0 ||
      progression.thresholds.some(
        (xp, index, thresholds) =>
          !Number.isSafeInteger(xp) || (index > 0 && xp <= (thresholds[index - 1] ?? 0)),
      ) ||
      !Number.isSafeInteger(progression.pointsPerLevel) ||
      progression.pointsPerLevel < 1 ||
      !Number.isSafeInteger(skillPointsAt(progression, progression.thresholds.length)))
  ) {
    throw new RangeError("Invalid level thresholds or skill point count.");
  }
  for (const item of Object.values(content.items ?? {})) {
    const profile = item?.explosion;
    if (
      profile &&
      (!Number.isSafeInteger(profile.radius) ||
        profile.radius < 0 ||
        !Number.isSafeInteger(profile.damage) ||
        profile.damage < 1 ||
        !Number.isSafeInteger(profile.terrainDamage) ||
        profile.terrainDamage < 0 ||
        !Number.isSafeInteger(profile.edgePercent) ||
        profile.edgePercent < 0 ||
        profile.edgePercent > 100)
    ) {
      throw new RangeError(`Invalid explosion profile for item ${item.id}.`);
    }
  }
  for (const [id, template] of Object.entries(content.effects ?? {})) {
    if (
      template &&
      (!Number.isSafeInteger(template.duration) ||
        template.duration < 1 ||
        (template.periodic &&
          (!Number.isSafeInteger(template.periodic.interval) || template.periodic.interval < 1)))
    ) {
      throw new RangeError(`Invalid timing for effect ${id}.`);
    }
  }
  const { playerId } = start;
  const { id: locationId, width, height, tiles, explored, entities, ...marks } = start.location;
  if (
    !Number.isSafeInteger(width) ||
    width < 1 ||
    !Number.isSafeInteger(height) ||
    height < 1 ||
    tiles.length !== width * height ||
    explored.length !== tiles.length ||
    tiles.some((index) => content.tiles[index] === undefined)
  ) {
    throw new Error("Invalid starting location grid.");
  }

  const ownedEntities: Record<EntityId, Entity> = {};
  const ids = new Set(Object.values(entities).map(({ id }) => id));
  let highestId = 0;
  for (const [key, corpse] of Object.entries(marks.corpses ?? {})) {
    const id = Number(key);
    if (
      key !== String(id) ||
      !Number.isSafeInteger(id) ||
      id < 1 ||
      id === Number.MAX_SAFE_INTEGER ||
      ids.has(id) ||
      !isInBounds(start.location, corpse.position)
    ) {
      throw new Error(`Invalid starting corpse ${key}.`);
    }
    ids.add(id);
    highestId = Math.max(highestId, id);
  }
  function checkItem(item: ItemInstance): void {
    if (
      itemsNeeded(content, item) !== 1 ||
      !Number.isSafeInteger(item.id) ||
      item.id < 1 ||
      item.id === Number.MAX_SAFE_INTEGER
    ) {
      throw new Error(`Invalid starting item ${item.id}.`);
    }
    highestId = Math.max(highestId, item.id);
  }
  for (const [key, entity] of Object.entries(entities)) {
    const { id, position } = entity;
    if (
      key !== String(id) ||
      !Number.isSafeInteger(id) ||
      id < 1 ||
      id === Number.MAX_SAFE_INTEGER
    ) {
      throw new Error(`Invalid starting entity ID ${key}.`);
    }
    highestId = Math.max(highestId, id);
    if (position && !isInBounds(start.location, position)) {
      throw new Error(`Entity ${id} is outside the starting location.`);
    }
    // Initializers may reuse component objects. Each entity must own its mutable state.
    const owned = structuredClone(entity);
    if (owned.item) {
      checkItem(owned.item);
      if (owned.item.id !== id || !position || owned.actor || owned.inventory) {
        throw new Error(`Invalid floor item ${id}.`);
      }
    }
    for (const item of owned.inventory?.items ?? []) {
      checkItem(item);
      if (ids.has(item.id)) {
        throw new Error(`Duplicate starting item ${item.id}.`);
      }
      ids.add(item.id);
    }
    for (const slot of EQUIP_SLOTS) {
      const equipped = owned.equipment?.[slot];
      if (equipped === undefined) {
        continue;
      }
      const item = owned.inventory?.items.find((entry) => entry.id === equipped);
      const template = item && content.items?.[item.templateId];
      if (!template || itemSlot(template) !== slot) {
        throw new Error(`Invalid starting equipment for entity ${id}.`);
      }
    }
    initializeActor(content, owned);
    ownedEntities[id] = owned;
  }
  let nextId = highestId + 1;
  for (const entity of Object.values(ownedEntities)) {
    initializeInventory(content, entity, () => {
      if (!Number.isSafeInteger(nextId + 1)) {
        throw new RangeError("Starting entities exceed the safe ID range.");
      }
      return nextId++;
    });
  }
  const player = ownedEntities[playerId];
  if (!player?.actor || !player.position) {
    throw new Error("Expected a positioned player actor in the starting location.");
  }
  if (progression) {
    player.progression ??= { xp: 0, allocation: [], visited: [] };
    const { xp, allocation } = player.progression;
    if (
      !Number.isSafeInteger(xp) ||
      xp < 0 ||
      allocation.some((attribute) => !isAttribute(attribute)) ||
      allocation.length > skillPointsAt(progression, levelFor(progression, xp))
    ) {
      throw new RangeError("Invalid starting character progression.");
    }
  }

  return {
    core: {
      meta: { worldSeed: seed },
      time: 0,
      rng: createRngState(seed),
      nextId,
      playerId,
      activeLocationId: locationId,
      log: [],
    },
    location: {
      ...structuredClone(marks),
      id: locationId,
      width,
      height,
      tiles: tiles.slice(),
      explored: explored.slice(),
      entities: ownedEntities,
    },
  };
}
