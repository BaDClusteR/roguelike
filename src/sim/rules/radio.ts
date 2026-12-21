import type { Point } from "../core/geometry";
import { distanceSquared } from "../core/geometry";
import type { LocationId } from "../core/ids";
import type { DeepReadonly } from "../state/readonly";
import type { CoreState, GameView, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { inDailyInterval, minuteOfDay } from "../world/schedule";
import { TICKS_PER_MINUTE } from "../core/time";
import { weatherAt, weatherRegion } from "../world/weather";
import type { WeatherKind } from "../world/weather";
import type { DailyInterval } from "../world/schedule";
import type { SiteId } from "../world/overworld";

export const radioBands = ["long", "short", "ultra"] as const;
export type RadioBandId = (typeof radioBands)[number];

/** A scale of the receiver. Frequencies are in kilohertz, places on the scale are whole steps. */
export interface RadioBand {
  readonly id: RadioBandId;
  readonly from: number;
  readonly step: number;
  readonly steps: number;
  readonly marks: readonly number[];
  /** Percents of the signal left on the surface and on each level below it; nothing deeper. */
  readonly depth: readonly number[];
}

export interface RadioStation {
  readonly id: `radio.${string}`;
  readonly band: RadioBandId;
  readonly at: number;
  /** Steps on both sides where something of it is still heard. */
  readonly width: number;
  readonly place: Point | { readonly site: SiteId };
  /** Cells of the region map; heard all over it when absent. */
  readonly radius?: number;
  /** Minutes of the day when it is on the air; always when absent. */
  readonly hours?: DailyInterval;
  readonly nameKey: string;
  readonly textKey: string;
  readonly thoughtKey: string;
  /** A couple of words about it for the journal. */
  readonly noteKey: string;
  /** Reads the weather of the four coming parts of the day instead of fixed words. */
  readonly forecast?: true;
}

export const dayParts = ["night", "morning", "day", "evening"] as const;
export type DayPart = (typeof dayParts)[number];

/** One part of the day in a forecast: what the sky will be in the middle of it. */
export interface ForecastPart {
  readonly part: DayPart;
  readonly kind: WeatherKind;
  readonly strong: boolean;
}

const PART_MINUTES = 6 * 60;

/** The weather of the four parts of the day that follow the one going on now, here. */
export function weatherForecast(
  content: ContentRegistry,
  { core, location }: DeepReadonly<GameView>,
): readonly ForecastPart[] {
  const rules = content.weather;
  if (!rules) {
    return [];
  }
  const minute = minuteOfDay(content, core.time);
  const next = (Math.floor(minute / PART_MINUTES) + 1) * PART_MINUTES;
  const region = weatherRegion(rules, core, location);
  return Array.from({ length: 4 }, (_, index) => {
    const start = next + index * PART_MINUTES;
    const middle = core.time + (start - minute + PART_MINUTES / 2) * TICKS_PER_MINUTE;
    const weather = weatherAt(core.meta.worldSeed, middle, region, rules);
    return {
      part: dayParts[Math.floor(start / PART_MINUTES) % 4]!,
      kind: weather.kind,
      strong: weather.strength >= 85,
    };
  });
}

export interface RadioRules {
  readonly bands: readonly RadioBand[];
  readonly stations: readonly RadioStation[];
}

/** The place of the pointer and the stations the Courier has listened to. */
export interface RadioState {
  band: RadioBandId;
  step: number;
  heard: string[];
  /** Stations something was caught of, clear or not, in the order they were first found. */
  caught?: string[];
}

export interface Reception {
  readonly station: RadioStation;
  /** From 0 to 1: how much of the words comes through. */
  readonly clarity: number;
}

/** The stations something was caught of, in the order they were found. */
export function caughtStations(
  content: ContentRegistry,
  core: DeepReadonly<CoreState>,
): readonly RadioStation[] {
  const ids = core.radio?.caught ?? core.radio?.heard ?? [];
  return ids.flatMap((id) => content.radio?.stations.find((station) => station.id === id) ?? []);
}

/** From here on something of a station comes through the noise. */
export const FAINT_RECEPTION = 0.08;

/** From here on every word is heard. */
export const CLEAR_RECEPTION = 0.9;
/** The signal keeps its strength over this part of the radius and then fades to nothing. */
const STEADY_PART = 0.6;

/** The cell of the region over the hero's head and the number of levels up to the surface. */
export function radioPosition(
  { world, playerId }: DeepReadonly<CoreState>,
  map: DeepReadonly<LocationState>,
): { readonly at?: Point; readonly depth: number } {
  const surface = (id: LocationId) => (world?.locations[id]?.kind === "dungeon" ? 1 : 0);
  if (!world?.overworld) {
    return { depth: surface(map.id) };
  }
  if (map.id === world.overworld) {
    const at = map.entities[playerId]?.position;
    return { ...(at && { at }), depth: 0 };
  }
  const queue: { id: LocationId; climbed: number }[] = [{ id: map.id, climbed: 0 }];
  const visited = new Set<LocationId>([map.id]);
  for (const { id, climbed } of queue) {
    const exits = world.locations[id]?.exits ?? [];
    const at =
      Object.values(world.sites ?? {}).find((site) => site.location === id)?.position ??
      exits.find(({ destination }) => destination === world.overworld)?.arrival;
    if (at) {
      return { at, depth: climbed + surface(id) };
    }
    for (const { kind, destination } of exits) {
      if ((kind === "up" || kind === "exit") && !visited.has(destination)) {
        visited.add(destination);
        queue.push({ id: destination, climbed: climbed + (kind === "up" ? 1 : 0) });
      }
    }
  }
  return { depth: surface(map.id) };
}

/** How much of a station gets to the hero, whatever the receiver is tuned to: from 0 to 1. */
export function radioSignal(
  { core, location }: DeepReadonly<GameView>,
  rules: RadioRules,
  station: RadioStation,
): number {
  const { at, depth } = radioPosition(core, location);
  const band = rules.bands.find(({ id }) => id === station.band);
  const through = (band?.depth[depth] ?? 0) / 100;
  if (through === 0 || station.radius === undefined) {
    return through;
  }
  const { place } = station;
  const source = "site" in place ? core.world?.sites?.[place.site]?.position : place;
  if (!at || !source) {
    return 0;
  }
  const away = Math.sqrt(distanceSquared(at, source)) / station.radius;
  return through * Math.max(0, Math.min(1, (1 - away) / (1 - STEADY_PART)));
}

export function onAir(content: ContentRegistry, station: RadioStation, at: number): boolean {
  return !station.hours || inDailyInterval(minuteOfDay(content, at), station.hours);
}

/** The strongest station at a place of the scale. */
export function radioReception(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  band: RadioBandId,
  step: number,
): Reception | undefined {
  let best: Reception | undefined;
  const { radio } = content;
  for (const station of radio?.stations ?? []) {
    const off = Math.abs(step - station.at) / station.width;
    if (!radio || station.band !== band || off >= 1 || !onAir(content, station, state.core.time)) {
      continue;
    }
    const clarity = Math.min(1, (1 - off) * 1.25) * radioSignal(state, radio, station);
    if (clarity > (best?.clarity ?? 0)) {
      best = { station, clarity };
    }
  }
  return best;
}

/** Where the pointer stands before anybody has touched the knob. */
export function radioTuning(
  { radio }: DeepReadonly<CoreState>,
  rules: RadioRules,
): { readonly band: RadioBandId; readonly step: number } {
  const [first] = rules.bands;
  return radio ?? { band: first?.id ?? "long", step: Math.floor((first?.steps ?? 0) / 5) };
}
