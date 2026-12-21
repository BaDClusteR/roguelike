import { isInBounds } from "../core/grid";
import type { EntityId } from "../core/ids";
import { createRngState } from "../core/rng";
import { initializeInventory, itemSlot, itemsNeeded } from "../rules/items";
import type { ContentRegistry } from "../templates";
import { initializeActor } from "./actor";
import { freshStatistics } from "./statistics";
import { EQUIP_SLOTS } from "./items";
import type { ItemInstance } from "./items";
import type { Entity, GameView, LocationState } from "./state";
import { isAttribute } from "./progression";
import { levelFor, skillPointsAt } from "../rules/progression";
import { initialNeeds, needGauges } from "../rules/needs";
import { MAX_LIGHT, validLight } from "../rules/light";
import { validBlast } from "../rules/blast";
import { MAX_NOISE } from "../rules/noise";

export interface GameStart {
  readonly location: LocationState;
  readonly playerId: EntityId;
}

export function createState(content: ContentRegistry, seed: string, start: GameStart): GameView {
  const progression = content.progression;
  const lighting = content.lighting;
  if (
    lighting &&
    (!Number.isSafeInteger(lighting.minimum) ||
      lighting.minimum < 1 ||
      lighting.minimum > MAX_LIGHT ||
      !Number.isSafeInteger(lighting.silhouetteRadius) ||
      lighting.silhouetteRadius < 0 ||
      Object.values(lighting.outdoor).some(
        (level) => !Number.isSafeInteger(level) || level < 0 || level > MAX_LIGHT,
      ) ||
      (lighting.terminal && !validLight(lighting.terminal)))
  ) {
    throw new RangeError("Invalid location lighting defaults.");
  }
  if (content.tiles.some(({ light }) => light && !validLight(light))) {
    throw new RangeError("Invalid tile light source.");
  }
  const needs = content.needs;
  if (needs) {
    for (const gauge of needGauges) {
      const track = needs[gauge];
      if (
        !Number.isSafeInteger(track.maximum) ||
        track.maximum <= 0 ||
        !Number.isSafeInteger(track.awake) ||
        !Number.isSafeInteger(track.sleeping) ||
        track.stages.some(
          ({ atMost, effect }, index) =>
            !Number.isSafeInteger(atMost) ||
            atMost < 0 ||
            atMost >= (track.stages[index + 1]?.atMost ?? track.maximum) ||
            content.effects?.[effect]?.need !== gauge,
        )
      ) {
        throw new RangeError(`Invalid needs track ${gauge}.`);
      }
    }
  }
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
    if (item?.light && (!validLight(item.light) || item.stackable)) {
      throw new RangeError(`Invalid light source for item ${item.id}.`);
    }
    const profile = item?.explosion;
    if (profile && !validBlast(profile)) {
      throw new RangeError(`Invalid explosion profile for item ${item.id}.`);
    }
    const thrown = item?.throwable;
    if (thrown) {
      const { effect } = thrown;
      const validEffect =
        effect.kind === "noise"
          ? Number.isSafeInteger(effect.loudness) &&
            effect.loudness >= 1 &&
            effect.loudness <= MAX_NOISE
          : effect.kind === "blast" || effect.kind === "mine"
            ? !!profile
            : Number.isSafeInteger(effect.radius) &&
              effect.radius >= 1 &&
              (effect.kind === "smoke"
                ? Number.isSafeInteger(effect.growth) && effect.growth > 0
                : Number.isSafeInteger(effect.steady) &&
                  effect.steady >= 0 &&
                  effect.steady < effect.duration &&
                  Number.isSafeInteger(effect.frightensFor) &&
                  effect.frightensFor >= 0 &&
                  effect.frightensFor <= effect.steady &&
                  !!content.items?.[effect.spent]);
      if (
        item.kind !== "misc" ||
        !Number.isSafeInteger(thrown.range) ||
        thrown.range < 1 ||
        (effect.kind !== "noise" &&
          effect.kind !== "mine" &&
          (!Number.isSafeInteger(effect.duration) || effect.duration < 1)) ||
        !validEffect
      ) {
        throw new RangeError(`Invalid throwable profile for item ${item.id}.`);
      }
    }
  }
  for (const [id, object] of Object.entries(content.objects ?? {})) {
    const explosive = object?.explosive;
    if (
      explosive &&
      (!Number.isSafeInteger(explosive.hp) || explosive.hp < 1 || !validBlast(explosive.blast))
    ) {
      throw new RangeError(`Invalid explosive object ${id}.`);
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
  if (needs) {
    player.needs ??= initialNeeds(needs);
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
      statistics: freshStatistics(),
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
