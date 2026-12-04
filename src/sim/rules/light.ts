import {
  bresenhamLine,
  CELL_FACES,
  cellFaceMask,
  chebyshevDistance,
  distanceSquared,
} from "../core/geometry";
import { powered } from "../world/facility";
import type { Point } from "../core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../core/grid";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import { dayPeriod } from "../world/schedule";
import type { DayPeriod } from "../world/schedule";
import type { Weather } from "../world/weather";
import { weatherModifier } from "../world/weather";
import { fieldOfView } from "./field-of-view";
import { activeFlares } from "./flares";
import { slotItem } from "./items";
import { SIGHT_UNITS_PER_CELL, smokeField, smokeSightCost } from "./smoke";

export const MAX_LIGHT = 100;
export type Lighting = "dark" | "lit" | "outdoor";
export type Visibility = "unseen" | "outline" | "visible";
export const lightTone = {
  ordinary: 0,
  psi: 1,
  flare: 2,
  white: 3,
  warm: 4,
  fire: 5,
  flashlight: 6,
} as const;
type SourceTone = Exclude<keyof typeof lightTone, "ordinary" | "flare">;
export interface LightSource {
  readonly radius: number;
  readonly intensity: number;
  readonly kind?: SourceTone;
  readonly nightOnly?: true;
}

export interface LightingRules {
  readonly minimum: number;
  readonly silhouetteRadius: number;
  readonly outdoor: Readonly<Record<DayPeriod, number>>;
  readonly terminal?: LightSource;
}

export interface LightField {
  readonly ambient: number;
  readonly levels: Uint8Array;
  readonly glow: Uint8Array;
  readonly kind: Uint8Array;
  readonly faces: ReadonlyMap<number, FaceLight>;
}

interface FaceLight {
  readonly levels: Uint8Array;
  readonly glow: Uint8Array;
  readonly kind: Uint8Array;
}

interface Source {
  readonly point: Point;
  readonly radius: number;
  readonly intensity: number;
  readonly kind: number;
  readonly nightOnly?: true;
}

interface Projection {
  readonly source: Source;
  readonly cells: readonly { index: number; distance: number; faces: number }[];
}

interface CachedLocation {
  static?: readonly Projection[];
  moving?: ReadonlyMap<string, Projection>;
  result?: { key: string; field: LightField };
}

const caches = new WeakMap<DeepReadonly<LocationState>, WeakMap<ContentRegistry, CachedLocation>>();

export function validLight(source: LightSource): boolean {
  return (
    Number.isSafeInteger(source.radius) &&
    source.radius >= 1 &&
    Number.isSafeInteger(source.intensity) &&
    source.intensity >= 1 &&
    source.intensity <= MAX_LIGHT &&
    (source.kind === undefined ||
      ["psi", "white", "warm", "fire", "flashlight"].includes(source.kind)) &&
    (source.nightOnly === undefined || source.nightOnly === true)
  );
}

export function surfaceLight(
  map: DeepReadonly<LocationState>,
  field: LightField,
  point: Point,
  eye?: Point,
) {
  const index = cellIndex(point, map.width);
  const surface = field.faces.get(index);
  if (!eye || !surface) {
    return {
      level: field.levels[index] ?? 0,
      glow: field.glow[index] ?? 0,
      kind: field.kind[index] ?? 0,
    };
  }
  const sides = cellFaceMask(point, eye);
  let level = field.ambient;
  let glow = 0;
  let kind = 0;
  for (let side = 0; side < CELL_FACES.length; side += 1) {
    if (sides & (1 << side)) {
      level = Math.max(level, surface.levels[side]!);
      if (surface.glow[side]! > glow) {
        glow = surface.glow[side]!;
        kind = surface.kind[side]!;
      }
    }
  }
  return { level, glow, kind };
}

export function invalidateLighting(location: DeepReadonly<LocationState>): void {
  caches.delete(location);
}

export function invalidateLightLevels(
  location: DeepReadonly<LocationState>,
  content: ContentRegistry,
): void {
  const cache = caches.get(location)?.get(content);
  if (cache) {
    delete cache.result;
  }
}

function project(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  source: Source,
): Projection {
  const { point, radius } = source;
  const geometry = fieldOfView(
    map,
    point,
    radius,
    (index) => !content.tiles[map.tiles[index]!]?.transparent,
  );
  const cells: Projection["cells"][number][] = [];
  const minX = Math.max(0, point.x - radius);
  const maxX = Math.min(map.width - 1, point.x + radius);
  for (
    let y = Math.max(0, point.y - radius);
    y <= Math.min(map.height - 1, point.y + radius);
    y += 1
  ) {
    for (let x = minX; x <= maxX; x += 1) {
      const index = y * map.width + x;
      const squared = distanceSquared(point, { x, y });
      if (geometry[index] && squared <= radius ** 2) {
        const faces = content.tiles[map.tiles[index]!]?.transparent
          ? 0
          : cellFaceMask({ x, y }, point);
        cells.push({
          index,
          distance: Math.ceil(Math.sqrt(squared) * SIGHT_UNITS_PER_CELL),
          faces,
        });
      }
    }
  }
  return { source, cells };
}

function source(point: Point, settings: LightSource): Source {
  return {
    point,
    radius: settings.radius,
    intensity: settings.intensity,
    kind: lightTone[settings.kind ?? "ordinary"],
    nightOnly: settings.nightOnly,
  };
}

function staticLights(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
): readonly Projection[] {
  const statics: Projection[] = [];
  if (content.tiles.some(({ light }) => !!light)) {
    for (let index = 0; index < map.tiles.length; index += 1) {
      const settings = content.tiles[map.tiles[index]!]?.light;
      if (settings && powered(map, map.facility?.lamps[index])) {
        statics.push(project(content, map, source(cellPoint(index, map.width), settings)));
      }
    }
  }
  return statics;
}

export function lightField(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  at: number,
  ignition?: {
    readonly device: number;
    readonly scale: number;
  },
  measure?: (calculate: () => LightField) => LightField,
  weather?: Weather,
): LightField {
  const rules = content.lighting;
  const period = dayPeriod(content, at);
  const baseAmbient =
    map.lighting === "dark"
      ? 0
      : map.lighting === "outdoor"
        ? (rules?.outdoor[period] ?? MAX_LIGHT)
        : MAX_LIGHT;
  const ambient = Math.round(
    (baseAmbient * (100 - weatherModifier(content, weather, "lightLoss"))) / 100,
  );
  let byContent = caches.get(map);
  if (!byContent) {
    byContent = new WeakMap();
    caches.set(map, byContent);
  }
  const cache = byContent.get(content) ?? {};
  if (!byContent.has(content)) {
    byContent.set(content, cache);
  }
  const moving: Source[] = [];
  const add = (point: Point, settings: DeepReadonly<LightSource> | undefined) => {
    if (settings && (!settings.nightOnly || period === "night" || period === "evening")) {
      moving.push(source(point, settings));
    }
  };
  for (const entity of Object.values(map.entities)) {
    const { position } = entity;
    if (position) {
      if (powered(map, entity.powered)) {
        add(position, entity.lightSource);
      }
      if (entity.terminal && powered(map, entity.powered)) {
        add(position, rules?.terminal);
      }
      if (entity.actor) {
        const lamp = slotItem(entity, "light");
        if (lamp?.lit) {
          add(position, content.items?.[lamp.templateId]?.light);
        }
      }
    }
  }
  for (const flare of activeFlares(content, map, at)) {
    const scale = ignition?.device === flare.id ? ignition.scale : 1;
    moving.push({
      point: flare.position,
      radius: Math.max(1, Math.ceil(flare.radius * scale)),
      intensity: Math.ceil(MAX_LIGHT * flare.glow * (0.5 + 0.5 * scale)),
      kind: lightTone.flare,
    });
  }
  const night = period === "night" || period === "evening";
  const sourceKey = ({ point, radius, intensity, kind }: Source) =>
    `${point.x},${point.y},${radius},${intensity},${kind}`;
  const key = `${ambient}/${night}/${map.smoke || map.devices ? at : ""}/${moving.map(sourceKey).join("/")}`;
  if (cache.result?.key === key) {
    return cache.result.field;
  }
  function calculate(): LightField {
    const size = map.tiles.length;
    const field = {
      ambient,
      levels: new Uint8Array(size).fill(ambient),
      glow: new Uint8Array(size),
      kind: new Uint8Array(size),
      faces: new Map<number, FaceLight>(),
    };
    const smoke = smokeField(content, map, at);
    const projections = new Map(
      moving.map((entry) => {
        const id = sourceKey(entry);
        return [id, cache.moving?.get(id) ?? project(content, map, entry)] as const;
      }),
    );
    cache.moving = projections;
    cache.static ??= staticLights(content, map);
    for (const { source: light, cells } of [...cache.static, ...projections.values()]) {
      if (light.nightOnly && !night) {
        continue;
      }
      const falloff = (light.radius + 1) * SIGHT_UNITS_PER_CELL;
      const appearance = light.kind !== lightTone.flashlight;
      for (const { index, distance, faces } of cells) {
        const cost =
          distance +
          (smoke ? smokeSightCost(smoke, map.width, light.point, cellPoint(index, map.width)) : 0);
        if (cost > light.radius * SIGHT_UNITS_PER_CELL) {
          continue;
        }
        const value = Math.max(1, light.intensity - Math.floor((cost * light.intensity) / falloff));
        if (faces) {
          const sides = field.faces.get(index) ?? {
            levels: new Uint8Array(CELL_FACES.length),
            glow: new Uint8Array(CELL_FACES.length),
            kind: new Uint8Array(CELL_FACES.length),
          };
          for (let side = 0; side < CELL_FACES.length; side += 1) {
            if (faces & (1 << side)) {
              sides.levels[side] = Math.max(sides.levels[side]!, value);
              if (appearance && value > sides.glow[side]!) {
                sides.glow[side] = value;
                sides.kind[side] = light.kind;
              }
            }
          }
          field.faces.set(index, sides);
        }
        field.levels[index] = Math.max(field.levels[index]!, value);
        if (appearance && value > field.glow[index]!) {
          field.glow[index] = value;
          field.kind[index] = light.kind;
        }
      }
    }
    return field;
  }
  const field = measure ? measure(calculate) : calculate();
  cache.result = { key, field };
  return field;
}

export function isLitFor(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  field: LightField,
  observer: DeepReadonly<Entity>,
  target: Point,
  fullbright = false,
): boolean {
  if (!observer.position || !isInBounds(map, target)) {
    return false;
  }
  const nightRadius = creatureTemplate(content, observer.templateId)?.nightSight ?? 1;
  return (
    fullbright ||
    chebyshevDistance(observer.position, target) <= nightRadius ||
    surfaceLight(map, field, target, observer.position).level >= (content.lighting?.minimum ?? 1)
  );
}

export function lightVisibility(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  field: LightField,
  observer: DeepReadonly<Entity>,
  target: Point,
  radius: number,
  fullbright = false,
): Visibility {
  if (isLitFor(content, map, field, observer, target, fullbright)) {
    return "visible";
  }
  const eye = observer.position;
  if (!eye) {
    return "unseen";
  }
  const atEye = field.levels[cellIndex(eye, map.width)] ?? 0;
  const darkRadius =
    map.lighting === "dark" && atEye < (content.lighting?.minimum ?? 1)
      ? 1
      : Math.max(1, Math.floor(radius / (map.lighting === "dark" ? 3 : 2)));
  return distanceSquared(eye, target) <= darkRadius ** 2 ? "outline" : "unseen";
}

export function hasDarkOutline(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  point: Point,
): boolean {
  if (!isInBounds(map, point)) {
    return false;
  }
  const index = cellIndex(point, map.width);
  const tile = content.tiles[map.tiles[index]!];
  return !!map.exits?.[index] || tile?.transparent === false || tile?.glyph?.fg === "door";
}

export function nearCampfire(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  eye: Point,
): boolean {
  for (let y = Math.max(0, eye.y - 2); y <= Math.min(map.height - 1, eye.y + 2); y += 1) {
    for (let x = Math.max(0, eye.x - 2); x <= Math.min(map.width - 1, eye.x + 2); x += 1) {
      if (
        distanceSquared(eye, { x, y }) <= 4 &&
        content.tiles[map.tiles[cellIndex({ x, y }, map.width)]!]?.light?.kind === "fire" &&
        bresenhamLine(eye, { x, y })
          .slice(1, -1)
          .every((point) => content.tiles[map.tiles[cellIndex(point, map.width)]!]?.transparent)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function silhouetteGlyph(
  content: ContentRegistry,
  eye: Point | undefined,
  creature: DeepReadonly<Entity>,
): string | undefined {
  const { position, actor, templateId } = creature;
  const range = content.lighting?.silhouetteRadius ?? 8;
  return eye && position && actor && distanceSquared(eye, position) <= range ** 2
    ? creatureTemplate(content, templateId)?.glyph?.ch
    : undefined;
}
