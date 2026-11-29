import type { Point } from "../core/geometry";
import { cellIndex, isInBounds } from "../core/grid";
import type { GridSize } from "../core/grid";
import type { EntityId, LocationId, TemplateId } from "../core/ids";
import type { GameStart } from "../state/create-state";
import type { ItemStack } from "../state/items";
import type { Entity } from "../state/state";

interface Spawn {
  readonly id: EntityId;
  readonly templateId: TemplateId;
  readonly position: Point;
}

export interface LocationBlueprint extends GridSize {
  readonly id: LocationId;
  readonly background: number;
  readonly areas: readonly (Point & GridSize & { readonly tile: number })[];
  readonly features: readonly (Point & { readonly tile: number })[];
  readonly player: Spawn;
  readonly actors?: readonly Spawn[];
  readonly floorItems?: readonly (ItemStack & { readonly position: Point })[];
}

export function buildStart(blueprint: LocationBlueprint): GameStart {
  const { id, width, height, background, player } = blueprint;
  const tiles = new Uint16Array(width * height).fill(background);

  for (const area of blueprint.areas) {
    const farCorner = { x: area.x + area.width - 1, y: area.y + area.height - 1 };
    if (
      area.width < 1 ||
      area.height < 1 ||
      !isInBounds(blueprint, area) ||
      !isInBounds(blueprint, farCorner)
    ) {
      throw new Error(`Invalid area in location ${id}.`);
    }
    for (let y = area.y; y <= farCorner.y; y += 1) {
      const row = cellIndex({ x: area.x, y }, width);
      tiles.fill(area.tile, row, row + area.width);
    }
  }

  for (const feature of blueprint.features) {
    if (!isInBounds(blueprint, feature)) {
      throw new Error(`Invalid feature in location ${id}.`);
    }
    tiles[cellIndex(feature, width)] = feature.tile;
  }

  const entities: Record<EntityId, Entity> = {};
  let nextId = 1;
  for (const spawn of [player, ...(blueprint.actors ?? [])]) {
    if (Object.hasOwn(entities, spawn.id)) {
      throw new Error(`Duplicate actor ${spawn.id} in location ${id}.`);
    }
    entities[spawn.id] = { ...spawn, actor: { nextActAt: 0 } };
    nextId = Math.max(nextId, spawn.id + 1);
  }
  for (const { position, ...stack } of blueprint.floorItems ?? []) {
    entities[nextId] = { id: nextId, position, item: { id: nextId, ...stack } };
    nextId += 1;
  }

  return {
    playerId: player.id,
    location: {
      id,
      width,
      height,
      tiles,
      explored: new Uint8Array(tiles.length),
      entities,
    },
  };
}
