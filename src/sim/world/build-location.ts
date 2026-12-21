import type { NpcGroupMembership } from "../ai/groups";
import type { Point } from "../core/geometry";
import { cellIndex, cellPoint, isInBounds, neighbors } from "../core/grid";
import type { GridSize } from "../core/grid";
import type { EntityId, FactionId, LocationId, TemplateId } from "../core/ids";
import type { GameStart } from "../state/create-state";
import type { ItemStack } from "../state/items";
import type { Activity, Entity, LocationState } from "../state/state";
import type { TraceDocument } from "./traces";
import type { Door } from "./world";
import type { ObjectId, ScriptZone, Trigger } from "../script/types";
import type { TerminalId } from "../terminal/types";
import type { ScheduleId } from "./schedule";
import type { Lighting, LightSource } from "../rules/light";

interface Spawn {
  readonly id: EntityId;
  readonly templateId: TemplateId;
  readonly npcGroup?: NpcGroupMembership;
  readonly position: Point;
  readonly tag?: string;
  readonly schedule?: ScheduleId;
  readonly lightSource?: LightSource;
  readonly activity?: Activity;
  readonly faction?: FactionId;
}

export interface LocationMap extends GridSize {
  readonly id: LocationId;
  readonly lighting?: Lighting;
  readonly background: number;
  readonly outline?: { readonly tile: number; readonly around: readonly number[] };
  readonly areas: readonly (Point & GridSize & { readonly tile: number })[];
  readonly features: readonly (Point & { readonly tile: number })[];
  readonly actors?: readonly Spawn[];
  readonly floorItems?: readonly (ItemStack & {
    readonly position: Point;
    /** A note or a device that can be read. */
    readonly readable?: TraceDocument;
  })[];
  readonly doors?: readonly (Door & { readonly position: Point })[];
  readonly objects?: readonly {
    readonly position: Point;
    readonly templateId: ObjectId;
    readonly tag?: string;
  }[];
  readonly terminals?: readonly { readonly position: Point; readonly templateId: TerminalId }[];
  readonly zones?: Readonly<Record<string, ScriptZone>>;
  readonly triggers?: readonly Trigger[];
}

export interface LocationBlueprint extends LocationMap {
  readonly player: Spawn;
}

export function buildLocation(blueprint: LocationMap): LocationState {
  const { id, width, height, background } = blueprint;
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

  const outline = blueprint.outline;
  if (outline) {
    const mask = tiles.slice();
    for (let index = 0; index < tiles.length; index += 1) {
      if (
        mask[index] === background &&
        neighbors(blueprint, cellPoint(index, width)).some((point) =>
          outline.around.includes(mask[cellIndex(point, width)]!),
        )
      ) {
        tiles[index] = outline.tile;
      }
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
  for (const spawn of blueprint.actors ?? []) {
    if (Object.hasOwn(entities, spawn.id)) {
      throw new Error(`Duplicate actor ${spawn.id} in location ${id}.`);
    }
    entities[spawn.id] = { ...spawn, actor: { nextActAt: 0 } };
    nextId = Math.max(nextId, spawn.id + 1);
  }
  for (const { position, ...stack } of blueprint.floorItems ?? []) {
    const fittings = stack.fittings && { fittings: [...stack.fittings] };
    entities[nextId] = { id: nextId, position, item: { id: nextId, ...stack, ...fittings } };
    nextId += 1;
  }
  for (const { position, templateId, tag } of blueprint.objects ?? []) {
    entities[nextId] = {
      id: nextId,
      position: { ...position },
      object: templateId,
      ...(tag ? { tag } : {}),
    };
    nextId += 1;
  }

  for (const { position, templateId } of blueprint.terminals ?? []) {
    entities[nextId] = { id: nextId, position: { ...position }, terminal: templateId };
    nextId += 1;
  }

  const location: LocationState = {
    id,
    ...(blueprint.lighting ? { lighting: blueprint.lighting } : {}),
    width,
    height,
    tiles,
    explored: new Uint8Array(tiles.length),
    entities,
    ...(blueprint.zones ? { zones: structuredClone(blueprint.zones) } : {}),
    ...(blueprint.triggers ? { triggers: structuredClone(blueprint.triggers) } : {}),
  };
  for (const { position, ...door } of blueprint.doors ?? []) {
    if (!isInBounds(blueprint, position)) {
      throw new Error(`Invalid door in location ${id}.`);
    }
    const index = cellIndex(position, width);
    (location.doors ??= {})[index] = door;
    tiles[index] = door.open ? door.openTile : door.closedTile;
  }
  return location;
}

export function buildStart(blueprint: LocationBlueprint): GameStart {
  return {
    playerId: blueprint.player.id,
    location: buildLocation({
      ...blueprint,
      actors: [blueprint.player, ...(blueprint.actors ?? [])],
    }),
  };
}
