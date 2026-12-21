import { standsInWay } from "./terrain";
import {
  bresenhamLine,
  CELL_FACES,
  CELL_QUARTERS,
  cellQuarterMask,
  chebyshevDistance,
  distanceSquared,
  step,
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
import { ringingLocks } from "../security/alarm";
import { activeFlares } from "./flares";
import { slotItem } from "./items";
import { SIGHT_UNITS_PER_CELL, smokeField, smokeSightCost } from "./smoke";

export const MAX_LIGHT = 100;
const BLOCK_LIGHT = 20;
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
  terminal: 7,
  alarm: 8,
  blast: 9,
} as const;
type SourceTone = Exclude<
  keyof typeof lightTone,
  "ordinary" | "flare" | "terminal" | "alarm" | "blast"
>;
/** The red light of a lock that calls for the guard. */
const ALARM_LIGHT = { radius: 5, intensity: 80 } as const;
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
  /** Quarters of a wall cell lit by the power of its block. */
  readonly blockQuarters?: Uint8Array;
  readonly levels: Uint8Array;
  readonly glow: Uint8Array;
  readonly kind: Uint8Array;
  readonly glowScale?: Float32Array;
  /** Light on the quarters of wall cells: each side of a wall has its own. */
  readonly walls: ReadonlyMap<number, WallLight>;
  /** Where the wall goes on from each opaque cell, bits of CELL_FACES. */
  readonly arms: Uint8Array;
  readonly shadow?: Float32Array;
}

export type LightAppearance = (
  point: Point,
  kind: number,
  ceiling: boolean,
) => number | { readonly glowScale: number };

interface WallLight {
  readonly levels: Uint8Array;
  readonly glow: Uint8Array;
  readonly kind: Uint8Array;
  readonly glowScale?: Float32Array;
}

interface Source {
  readonly point: Point;
  readonly radius: number;
  readonly intensity: number;
  readonly kind: number;
  readonly nightOnly?: true;
  readonly ceiling?: boolean;
}

interface Projection {
  readonly source: Source;
  readonly cells: readonly { index: number; distance: number; quarters: number }[];
}

interface CachedLocation {
  static?: readonly Projection[];
  arms?: Uint8Array;
  block?: { levels: Uint8Array; quarters: Uint8Array };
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

export interface SurfaceLight {
  readonly level: number;
  readonly glow: number;
  readonly kind: number;
  readonly glowScale: number;
}

function wallQuarters(
  map: DeepReadonly<LocationState>,
  field: LightField,
  point: Point,
  eye: Point | undefined,
): { surface?: WallLight; block: number; seen: number } | undefined {
  const index = cellIndex(point, map.width);
  const surface = field.walls.get(index);
  const block = field.blockQuarters?.[index] ?? 0;
  return eye && (surface || block)
    ? { surface, block, seen: cellQuarterMask(point, eye, field.arms[index] ?? 0) }
    : undefined;
}

export function surfaceLight(
  map: DeepReadonly<LocationState>,
  field: LightField,
  point: Point,
  eye?: Point,
): SurfaceLight {
  const wall = wallQuarters(map, field, point, eye);
  if (!wall) {
    const index = cellIndex(point, map.width);
    return {
      level: field.levels[index] ?? 0,
      glow: field.glow[index] ?? 0,
      kind: field.kind[index] ?? 0,
      glowScale: field.glowScale?.[index] ?? 1,
    };
  }
  const { surface, block, seen } = wall;
  let level = block & seen ? BLOCK_LIGHT : field.ambient;
  let glow = 0;
  let kind = 0;
  let glowScale = 1;
  for (let quarter = 0; surface && quarter < CELL_QUARTERS; quarter += 1) {
    if (seen & (1 << quarter)) {
      level = Math.max(level, surface.levels[quarter]!);
      if (surface.glow[quarter]! > glow) {
        glow = surface.glow[quarter]!;
        kind = surface.kind[quarter]!;
        glowScale = surface.glowScale?.[quarter] ?? 1;
      }
    }
  }
  return { level, glow, kind, glowScale };
}

export interface SurfaceGlow extends Omit<SurfaceLight, "level"> {
  /** Bits of the lit quarters; absent when the whole cell is lit. */
  readonly quarters?: number;
}

/** The colored light to paint on a cell: on a wall only its lit quarters that the eye can see. */
export function surfaceGlow(
  map: DeepReadonly<LocationState>,
  field: LightField,
  point: Point,
  eye?: Point,
): readonly SurfaceGlow[] {
  const wall = wallQuarters(map, field, point, eye);
  if (!wall) {
    const { glow, kind, glowScale } = surfaceLight(map, field, point, eye);
    return glow > 0 ? [{ glow, kind, glowScale }] : [];
  }
  const { surface, seen } = wall;
  const result: (SurfaceGlow & { quarters: number })[] = [];
  for (let quarter = 0; surface && quarter < CELL_QUARTERS; quarter += 1) {
    const bit = 1 << quarter;
    const glow = surface.glow[quarter]!;
    if (!(seen & bit) || glow === 0) {
      continue;
    }
    const kind = surface.kind[quarter]!;
    const glowScale = surface.glowScale?.[quarter] ?? 1;
    const same = result.findIndex(
      (entry) => entry.glow === glow && entry.kind === kind && entry.glowScale === glowScale,
    );
    if (same < 0) {
      result.push({ glow, kind, glowScale, quarters: bit });
    } else {
      result[same] = { ...result[same]!, quarters: result[same]!.quarters | bit };
    }
  }
  return result;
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

function wallArms(content: ContentRegistry, map: DeepReadonly<LocationState>): Uint8Array {
  const arms = new Uint8Array(map.tiles.length);
  const opaque = (index: number) => !content.tiles[map.tiles[index]!]?.transparent;
  // An open door lets the light through, but the wall still goes on behind its frame.
  const wall = (index: number) => opaque(index) || map.doors?.[index] !== undefined;
  for (let index = 0; index < arms.length; index += 1) {
    if (!opaque(index)) {
      continue;
    }
    const point = cellPoint(index, map.width);
    for (const [side, direction] of CELL_FACES.entries()) {
      const next = step(point, direction);
      if (!isInBounds(map, next) || wall(cellIndex(next, map.width))) {
        arms[index] = arms[index]! | (1 << side);
      }
    }
  }
  return arms;
}

function project(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  arms: Uint8Array,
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
        const quarters = content.tiles[map.tiles[index]!]?.transparent
          ? 0
          : cellQuarterMask({ x, y }, point, arms[index]!);
        cells.push({
          index,
          distance: Math.ceil(Math.sqrt(squared) * SIGHT_UNITS_PER_CELL),
          quarters,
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

// Built alongside static light projections. Switching a circuit or changing terrain
// invalidates both. A shared wall only receives light on the side facing the block.
function blockLighting(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  arms: Uint8Array,
) {
  const levels = new Uint8Array(map.tiles.length);
  const quarters = new Uint8Array(map.tiles.length);
  for (const room of map.facility!.rooms) {
    if (!map.power?.[room.zone]) {
      continue;
    }
    for (const cell of [...room.cells, ...room.doors]) {
      if (!content.tiles[map.tiles[cell]!]?.transparent) {
        continue;
      }
      levels[cell] = BLOCK_LIGHT;
      const point = cellPoint(cell, map.width);
      for (const direction of CELL_FACES) {
        const next = step(point, direction);
        if (!isInBounds(map, next)) {
          continue;
        }
        const neighbor = cellIndex(next, map.width);
        if (!content.tiles[map.tiles[neighbor]!]?.transparent) {
          levels[neighbor] = BLOCK_LIGHT;
          quarters[neighbor] = quarters[neighbor]! | cellQuarterMask(next, point, arms[neighbor]!);
        }
      }
    }
  }
  return { levels, quarters };
}

function staticLights(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  arms: Uint8Array,
): readonly Projection[] {
  const statics: Projection[] = [];
  if (content.tiles.some(({ light }) => !!light)) {
    for (let index = 0; index < map.tiles.length; index += 1) {
      const settings = content.tiles[map.tiles[index]!]?.light;
      if (settings && powered(map, map.facility?.lamps[index])) {
        statics.push(
          project(content, map, arms, {
            ...source(cellPoint(index, map.width), settings),
            ceiling: content.tiles[map.tiles[index]!]?.hiddenLight === true,
          }),
        );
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
  visual?: LightAppearance,
  /** An explosion lights the place only while it is drawn, so it never gets into the rules. */
  flash?: { readonly point: Point; readonly radius: number; readonly intensity: number },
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
      if (entity.terminal && rules?.terminal && powered(map, entity.powered)) {
        moving.push({
          ...source(position, rules.terminal),
          kind: lightTone.terminal,
          intensity: Math.round(rules.terminal.intensity * 2),
        });
      }
      if (entity.actor) {
        const lamp = slotItem(entity, "light");
        if (lamp?.lit) {
          add(position, content.items?.[lamp.templateId]?.light);
        }
      }
    }
  }
  for (const point of ringingLocks(content, map, at)) {
    moving.push({ point, ...ALARM_LIGHT, kind: lightTone.alarm });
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
  if (flash) {
    moving.push({ ...flash, kind: lightTone.blast });
  }
  const night = period === "night" || period === "evening";
  const sourceKey = ({ point, radius, intensity, kind }: Source) =>
    `${point.x},${point.y},${radius},${intensity},${kind}`;
  const key = `${ambient}/${night}/${map.smoke || map.devices ? at : ""}/${moving.map(sourceKey).join("/")}`;
  if (!visual && cache.result?.key === key) {
    return cache.result.field;
  }
  function calculate(): LightField {
    const size = map.tiles.length;
    const arms = (cache.arms ??= wallArms(content, map));
    if (map.lighting === "dark" && map.facility && map.power) {
      cache.block ??= blockLighting(content, map, arms);
    }
    const block = map.lighting === "dark" ? cache.block : undefined;
    const field = {
      ambient,
      blockQuarters: block?.quarters,
      arms,
      levels: block ? block.levels.slice() : new Uint8Array(size).fill(ambient),
      glow: new Uint8Array(size),
      kind: new Uint8Array(size),
      glowScale: visual && new Float32Array(size),
      walls: new Map<number, WallLight>(),
    };
    const smoke = smokeField(content, map, at);
    const shadow = visual && new Float32Array(size);
    const fills = shadow && new Uint16Array(size);
    const blockers = visual
      ? Object.values(map.entities).flatMap(({ position, actor, object }) =>
          position && (actor || standsInWay(content, object)) ? [position] : [],
        )
      : [];
    const projections = new Map(
      moving.map((entry) => {
        const id = sourceKey(entry);
        return [id, cache.moving?.get(id) ?? project(content, map, arms, entry)] as const;
      }),
    );
    cache.moving = projections;
    cache.static ??= staticLights(content, map, arms);
    for (const { source: light, cells } of [...cache.static, ...projections.values()]) {
      if (light.nightOnly && !night) {
        continue;
      }
      const falloff = (light.radius + 1) * SIGHT_UNITS_PER_CELL;
      const appearance = light.kind !== lightTone.flashlight;
      const shadowStrength = light.ceiling ? 2.4 : light.kind === lightTone.terminal ? 2.7 : 1.8;
      const style = visual?.(light.point, light.kind, light.ceiling === true) ?? 1;
      const scale = typeof style === "number" ? style : 1;
      const glowScale = typeof style === "number" ? 1 : style.glowScale;
      const shadows = blockers.filter((blocker) => {
        const distance = distanceSquared(blocker, light.point);
        return distance > 0 && distance < light.radius ** 2;
      });
      for (const { index, distance, quarters } of cells) {
        const point = cellPoint(index, map.width);
        const cost = distance + (smoke ? smokeSightCost(smoke, map.width, light.point, point) : 0);
        if (cost > light.radius * SIGHT_UNITS_PER_CELL) {
          continue;
        }
        const value = Math.min(
          MAX_LIGHT,
          Math.round(
            scale * Math.max(1, light.intensity - Math.floor((cost * light.intensity) / falloff)),
          ),
        );
        if (shadow && fills && value > 0 && appearance) {
          let shade = 0;
          const dx = point.x - light.point.x;
          const dy = point.y - light.point.y;
          const reach = Math.sqrt(dx * dx + dy * dy);
          for (const blocker of reach > 0 ? shadows : []) {
            const bx = blocker.x - light.point.x;
            const by = blocker.y - light.point.y;
            const along = (bx * dx + by * dy) / reach;
            const behind = reach - along;
            const length = light.ceiling ? 0.5 + along * 0.55 : 2 + light.radius / 2;
            if (along <= 0 || behind < 0.5 || behind > length) {
              continue;
            }
            const offset = Math.abs(bx * dy - by * dx) / reach;
            const edge = 0.58 + behind * 0.12;
            const strength =
              shadowStrength *
              (0.52 - (0.24 * along) / light.radius) *
              (1 - (behind - 0.5) / length) *
              Math.max(0, 1 - offset / edge);
            shade = Math.min(1, Math.max(shade, strength));
          }
          if (shade > 0) {
            shadow[index] = 1 - (1 - shadow[index]!) * (1 - shade);
          } else {
            fills[index] = fills[index]! + 1;
          }
        }
        if (quarters) {
          const wall = field.walls.get(index) ?? {
            levels: new Uint8Array(CELL_QUARTERS),
            glow: new Uint8Array(CELL_QUARTERS),
            kind: new Uint8Array(CELL_QUARTERS),
            glowScale: visual && new Float32Array(CELL_QUARTERS),
          };
          for (let quarter = 0; quarter < CELL_QUARTERS; quarter += 1) {
            if (quarters & (1 << quarter)) {
              wall.levels[quarter] = Math.max(wall.levels[quarter]!, value);
              if (appearance && value > wall.glow[quarter]!) {
                wall.glow[quarter] = value;
                wall.kind[quarter] = light.kind;
                if (wall.glowScale) {
                  wall.glowScale[quarter] = glowScale;
                }
              }
            }
          }
          field.walls.set(index, wall);
        }
        field.levels[index] = Math.max(field.levels[index]!, value);
        if (appearance && value > field.glow[index]!) {
          field.glow[index] = value;
          field.kind[index] = light.kind;
          if (field.glowScale) {
            field.glowScale[index] = glowScale;
          }
        }
      }
    }
    if (shadow && fills) {
      for (let index = 0; index < size; index += 1) {
        shadow[index] = shadow[index]! * 0.5 ** fills[index]!;
      }
      return { ...field, shadow };
    }
    return field;
  }
  const field = measure ? measure(calculate) : calculate();
  if (!visual) {
    cache.result = { key, field };
  }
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
