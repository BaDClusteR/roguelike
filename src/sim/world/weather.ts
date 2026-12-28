import type { Point } from "../core/geometry";
import { hashString } from "../core/hash";
import { TICKS_PER_MINUTE } from "../core/time";
import type { DeepReadonly } from "../state/readonly";
import type { CoreState, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";

export const weatherKinds = ["rain", "clear", "overcast", "fog", "storm"] as const;
export type WeatherKind = (typeof weatherKinds)[number];

export interface Weather {
  readonly kind: WeatherKind;
  readonly strength: number;
}

export interface WeatherRules {
  readonly interval: number;
  readonly regionSize?: number;
  /** The sky the game begins with. */
  readonly start: WeatherKind;
  readonly transitions: Readonly<Record<WeatherKind, Readonly<Record<WeatherKind, number>>>>;
  readonly effects: Readonly<
    Partial<
      Record<
        WeatherKind,
        {
          readonly lightLoss?: number;
          readonly sightLoss?: number;
          readonly noiseLoss?: number;
          readonly travelExtra?: number;
        }
      >
    >
  >;
}

export const WEATHER_OVERRIDE = "dev.weather";

export function isWeatherKind(kind: unknown): kind is WeatherKind {
  return weatherKinds.some((candidate) => candidate === kind);
}

export function weatherAt(
  seed: string,
  time: number,
  region: string,
  rules: WeatherRules,
): Weather {
  const segment = Math.floor(time / rules.interval);
  const key = `${seed}/weather/${region}/`;
  // Any kind can transition to rain at small rolls. Each block also guarantees
  // one such transition at a seeded offset, bounding the backward search.
  const shared = Math.min(...weatherKinds.map((kind) => rules.transitions[kind].rain));
  const blockSize = 128;
  const block = Math.floor(segment / blockSize);
  const anchor = (index: number) =>
    index * blockSize + (hashString(`${key}anchor/${index}`) % blockSize);
  const currentAnchor = anchor(block);
  const lowerBound = currentAnchor <= segment ? currentAnchor : Math.max(0, anchor(block - 1));
  const roll = (index: number) => hashString(key + index) % 100;
  let start = segment;
  while (start > lowerBound && roll(start) >= shared) {
    start -= 1;
  }
  let kind: WeatherKind = start === 0 ? rules.start : "rain";
  for (let index = start + 1; index <= segment; index += 1) {
    let ticket = roll(index);
    const row: Readonly<Record<WeatherKind, number>> = rules.transitions[kind];
    for (const next of weatherKinds) {
      ticket -= row[next];
      if (ticket < 0) {
        kind = next;
        break;
      }
    }
  }
  return {
    kind,
    strength: kind === "clear" ? 0 : 65 + (hashString(`${key}${segment}/strength`) % 36),
  };
}

export function weatherRegion(
  rules: WeatherRules,
  core: DeepReadonly<CoreState>,
  map: DeepReadonly<LocationState>,
): string {
  const { world, playerId } = core;
  if (!rules.regionSize || !world?.overworld) {
    return "default";
  }
  const anchor =
    map.id === world.overworld
      ? map.entities[playerId]?.position
      : (Object.values(world.sites ?? {}).find((site) => site.location === map.id)?.position ??
        Object.values(map.exits ?? {}).find((exit) => exit.destination === world.overworld)
          ?.arrival);
  return anchor
    ? `${Math.floor(anchor.x / rules.regionSize)},${Math.floor(anchor.y / rules.regionSize)}`
    : "default";
}

export function localWeather(
  content: ContentRegistry,
  core: DeepReadonly<CoreState>,
  map: DeepReadonly<LocationState>,
  at = core.time,
): Weather | undefined {
  const rules = content.weather;
  const kind = core.world?.locations[map.id]?.kind;
  // A settlement may stand under the open sky or inside a building: its lighting tells which.
  const outdoor = kind === "overworld" || kind === "outdoor" || map.lighting === "outdoor";
  if (!rules || !outdoor) {
    return;
  }
  const override = core.flags?.[WEATHER_OVERRIDE];
  return isWeatherKind(override)
    ? { kind: override, strength: override === "clear" ? 0 : 100 }
    : weatherAt(core.meta.worldSeed, at, weatherRegion(rules, core, map), rules);
}

export function isWet(kind: WeatherKind | undefined): boolean {
  return kind === "rain" || kind === "storm";
}

const SOAKING = 20 * TICKS_PER_MINUTE;
const DRYING = 120 * TICKS_PER_MINUTE;

// How wet the open ground is, from 0 to 1. Like the weather itself it is computed, not stored.
export function groundWetness(
  content: ContentRegistry,
  core: DeepReadonly<CoreState>,
  map: DeepReadonly<LocationState>,
  at = core.time,
): number {
  const rules = content.weather;
  const current = localWeather(content, core, map, at);
  if (!rules || !current) {
    return 0;
  }
  const wet = isWet(current.kind);
  if (isWeatherKind(core.flags?.[WEATHER_OVERRIDE])) {
    return wet ? 1 : 0;
  }
  const since = at % rules.interval;
  const start = at - since;
  const region = weatherRegion(rules, core, map);
  const soaked = start > 0 && isWet(weatherAt(core.meta.worldSeed, start - 1, region, rules).kind);
  if (wet) {
    return soaked ? 1 : Math.min(1, since / SOAKING);
  }
  return soaked ? Math.max(0, 1 - since / DRYING) : 0;
}

export function underRoof(
  content: ContentRegistry,
  map: DeepReadonly<LocationState>,
  { x, y }: Point,
): boolean {
  return !!content.roofs?.[map.id]?.some(
    (roof) => x >= roof.x && x < roof.x + roof.width && y >= roof.y && y < roof.y + roof.height,
  );
}

export function weatherModifier(
  content: ContentRegistry,
  weather: Weather | undefined,
  statistic: "lightLoss" | "sightLoss" | "noiseLoss" | "travelExtra",
): number {
  return weather
    ? Math.round(
        ((content.weather?.effects[weather.kind]?.[statistic] ?? 0) * weather.strength) / 100,
      )
    : 0;
}

export function weatherSight(content: ContentRegistry, radius: number, weather?: Weather): number {
  return radius - Math.round((radius * weatherModifier(content, weather, "sightLoss")) / 100);
}
