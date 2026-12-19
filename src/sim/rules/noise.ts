import { bresenhamLine, CELL_FACES, chebyshevDistance, step } from "../core/geometry";
import type { Direction, Point } from "../core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../core/grid";
import type { EntityId } from "../core/ids";
import type { Cry } from "../events/event";
import { TICKS_PER_SECOND } from "../core/time";
import type { DeepReadonly } from "../state/readonly";
import type { BrainMemory, GameView, LocationState } from "../state/state";
import type { ItemTemplateId } from "../state/items";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import { activityOf } from "./activity";
import { doorAt, tileAt } from "./terrain";
import type { Weather } from "../world/weather";
import { localWeather, weatherModifier } from "../world/weather";

export const noiseKinds = [
  "step",
  "melee",
  "door",
  "shout",
  "shot",
  "impact",
  "alarm",
  "blast",
  "decoy",
  "generator",
] as const;
export type NoiseKind = (typeof noiseKinds)[number];
export type NoiseReaction = "ignore" | "investigate" | "flee" | "alarm";
export const MAX_NOISE = 100;
/** From here on a sound is loud enough to startle. */
const LOUD_NOISE = 16;
export const WATCH_TICKS = 3 * TICKS_PER_SECOND;

export interface NoiseRules {
  readonly loudness: Readonly<
    Record<Exclude<NoiseKind, "generator">, number> & { generator?: number }
  >;
  readonly doorLoss: number;
  readonly hearing: number;
  readonly wake: number;
  /** How far the voices of beasts carry. */
  readonly cries?: Readonly<Record<Cry, number>>;
}

export interface HeardNoise {
  readonly position: Point;
  readonly kind: NoiseKind;
  readonly at: number;
  readonly loudness: number;
  readonly reaction: Exclude<NoiseReaction, "ignore">;
  readonly repeats: number;
  readonly alarmed?: true;
  readonly checkingSince?: number;
}

export interface NoiseSource {
  readonly position: Point;
  readonly kind: NoiseKind;
  readonly loudness?: number;
}

export interface NoiseField {
  readonly location: string;
  readonly levels: Uint8Array;
  readonly position: Point;
  readonly peak: number;
}

export function noiseField(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  position: Point,
  loudness: number,
  weather?: Weather,
): NoiseField {
  const peak = Math.max(0, Math.min(MAX_NOISE, Math.trunc(loudness)));
  const levels = new Uint8Array(map.tiles.length);
  const field = { location: map.id, levels, position, peak };
  if (!peak || !isInBounds(map, position)) {
    return field;
  }
  // Quarter-volume units allow mild weather to absorb a fraction per cell.
  const extra = weatherModifier(content, weather, "noiseLoss");
  const unit = extra > 0 ? 4 : 1;
  const reached = extra > 0 ? new Uint16Array(levels.length) : levels;
  const maximum = peak * unit;
  const buckets: number[][] = Array.from({ length: maximum + 1 }, () => []);
  const start = cellIndex(position, map.width);
  reached[start] = maximum;
  buckets[maximum]!.push(start);
  const doorLoss = (content.noise?.doorLoss ?? 12) * unit;
  for (let volume = maximum; volume > unit; volume -= 1) {
    for (const index of buckets[volume]!) {
      if (reached[index] !== volume) {
        continue;
      }
      const from = cellPoint(index, map.width);
      for (const direction of CELL_FACES) {
        const point = step(from, direction);
        const tile = tileAt(content, map, point);
        const closed = doorAt(map, point)?.open === false;
        if (!closed && !tile?.transparent) {
          continue;
        }
        const next = volume - unit - extra - (closed ? doorLoss : 0);
        const target = cellIndex(point, map.width);
        if (next > reached[target]!) {
          reached[target] = next;
          buckets[next]!.push(target);
        }
      }
    }
  }
  if (reached !== levels) {
    for (let index = 0; index < levels.length; index += 1) {
      levels[index] = Math.floor(reached[index]! / unit);
    }
  }
  return field;
}

export function memoryOfSound(
  memory: BrainMemory,
  at: number,
  seesEnemy = false,
): Pick<BrainMemory, "awareness" | "noise" | "awakenedUntil" | "decoyAt"> {
  const { awareness, noise, awakenedUntil, decoyAt } = memory;
  const result: {
    awareness?: BrainMemory["awareness"];
    noise?: HeardNoise;
    awakenedUntil?: number;
    decoyAt?: number;
  } = {};
  if (seesEnemy) {
    result.awareness = {
      level: "alert",
      until: Math.min(Number.MAX_SAFE_INTEGER, at + 12 * TICKS_PER_SECOND),
    };
  } else if (awareness && awareness.until > at) {
    result.awareness = awareness;
  } else if (awareness?.level === "alert" && awareness.until + 6 * TICKS_PER_SECOND > at) {
    result.awareness = { level: "suspicious", until: awareness.until + 6 * TICKS_PER_SECOND };
  }
  if (
    noise &&
    at - noise.at < (noise.reaction === "flee" ? 6 : 25) * TICKS_PER_SECOND &&
    (noise.checkingSince === undefined || at - noise.checkingSince < WATCH_TICKS)
  ) {
    result.noise = noise;
  }
  if (awakenedUntil !== undefined && awakenedUntil > at) {
    result.awakenedUntil = awakenedUntil;
  }
  if (decoyAt !== undefined && at - decoyAt < 15 * TICKS_PER_SECOND) {
    result.decoyAt = decoyAt;
  }
  return result;
}

export function hasNoiseTask(memory: BrainMemory | undefined, at: number): boolean {
  return !!memory && !!memoryOfSound(memory, at).noise;
}

export function noiseBearing(eye: Point, source: Point): Direction {
  const dx = source.x - eye.x;
  const dy = source.y - eye.y;
  if (Math.abs(dx) > Math.abs(dy) * 2) {
    return dx > 0 ? "east" : "west";
  }
  if (Math.abs(dy) > Math.abs(dx) * 2 || dx === 0) {
    return dy > 0 ? "south" : "north";
  }
  return dx > 0 ? (dy > 0 ? "southEast" : "northEast") : dy > 0 ? "southWest" : "northWest";
}

export function nearbyNoiseMarker(source: Point, listener: Point): Point {
  return bresenhamLine(source, listener)[1] ?? source;
}

export function emitNoise(
  state: GameView,
  content: ContentRegistry,
  sound: NoiseSource,
  sourceId: EntityId,
  spread: (calculate: () => NoiseField) => NoiseField = (calculate) => calculate(),
) {
  const rules = content.noise;
  if (!rules) {
    return;
  }
  const { location, core } = state;
  const { position, kind } = sound;
  const loudness = sound.loudness ?? rules.loudness[kind] ?? 0;
  const weather = localWeather(content, core, location);
  const field = spread(() => noiseField(content, location, position, loudness, weather));
  let listeners = 0;
  let heardByPlayer: number | undefined;
  const callers: { id: EntityId; cry: Cry }[] = [];
  for (const entity of Object.values(location.entities)) {
    if (entity.id === sourceId || !entity.actor || !entity.position) {
      continue;
    }
    const volume = field.levels[cellIndex(entity.position, location.width)] ?? 0;
    const threshold = creatureTemplate(content, entity.templateId)?.hearing ?? rules.hearing;
    if (threshold === 0 || volume < threshold) {
      continue;
    }
    if (entity.id === core.playerId) {
      heardByPlayer = volume;
      continue;
    }
    const brain = entity.brain;
    if (!brain) {
      continue;
    }
    const activity = activityOf(content, entity, core.time, location);
    const asleep = activity === "sleep";
    if (asleep) {
      if (volume < rules.wake) {
        continue;
      }
      brain.memory = {
        ...brain.memory,
        awakenedUntil: Math.min(Number.MAX_SAFE_INTEGER, core.time + 30 * TICKS_PER_SECOND),
      };
    }
    if (entity.activity === "sleep" || (entity.activity === "eat" && volume >= rules.wake)) {
      delete entity.activity;
    }
    const response = content.brains?.[brain.profileId]?.noise;
    const reaction = response?.[kind] ?? response?.default;
    if (!reaction || reaction === "ignore") {
      continue;
    }
    const memory = memoryOfSound(brain.memory, core.time);
    if (kind === "decoy" && memory.decoyAt !== undefined) {
      const level = memory.awareness?.level ?? "suspicious";
      brain.memory = {
        ...brain.memory,
        awareness: {
          level,
          until: Math.max(
            memory.awareness?.until ?? 0,
            Math.min(Number.MAX_SAFE_INTEGER, core.time + 8 * TICKS_PER_SECOND),
          ),
        },
      };
      continue;
    }
    const last = memory.noise;
    // Footsteps cannot displace the source of a louder sound that is still being checked.
    if (last && field.peak < last.loudness) {
      continue;
    }
    const nearby =
      volume <= threshold + 4 && chebyshevDistance(position, entity.position) > 3
        ? nearbyNoiseMarker(position, entity.position)
        : undefined;
    const estimate = nearby && tileAt(content, location, nearby)?.passable ? nearby : position;
    const repeated =
      last &&
      last.kind === kind &&
      core.time - last.at <= 8 * TICKS_PER_SECOND &&
      chebyshevDistance(last.position, estimate) <= 2;
    const repeats = repeated ? Math.min(3, last.repeats + 1) : 1;
    const level =
      memory.awareness?.level === "alert" || (field.peak >= 16 && repeats >= 3)
        ? "alert"
        : "suspicious";
    brain.memory = {
      ...brain.memory,
      ...(kind === "decoy" ? { decoyAt: core.time } : {}),
      awareness: {
        level,
        until: Math.min(
          Number.MAX_SAFE_INTEGER,
          core.time + (level === "alert" ? 12 : 8) * TICKS_PER_SECOND,
        ),
      },
      noise: {
        kind,
        position: { ...estimate },
        at: core.time,
        loudness: field.peak,
        reaction,
        repeats,
        ...(repeated && last.alarmed ? { alarmed: true } : {}),
      },
    };
    // It gives voice once, when it turns to a new loud sound and has no enemy before its eyes.
    const cry = creatureTemplate(content, entity.templateId)?.voice?.noise;
    if (cry && !last && field.peak >= LOUD_NOISE && memory.awareness?.level !== "alert") {
      callers.push({ id: entity.id, cry });
    }
    listeners += 1;
  }
  return { field, listeners, heardByPlayer, callers };
}

export function weaponNoise(
  content: ContentRegistry,
  weapon: { readonly loudness?: number; readonly ammo?: ItemTemplateId },
): number | undefined {
  const ammo = weapon.ammo && content.items?.[weapon.ammo];
  const base = weapon.loudness ?? content.noise?.loudness[weapon.ammo ? "shot" : "melee"];
  return base === undefined ? undefined : base + (ammo ? (ammo.loudness ?? 0) : 0);
}
