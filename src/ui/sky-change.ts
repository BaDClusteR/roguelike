import { TICKS_PER_MINUTE } from "../sim/core/time";
import type { ContentRegistry } from "../sim/templates";
import type { Weather, WeatherKind } from "../sim/world/weather";

/** From a clear sky to a full rain, in milliseconds of the real time. */
const CHANGE_MS = 24_000;
/** After a longer rest the weather is simply another one. */
const JUMP = 5 * TICKS_PER_MINUTE;

const shownKinds = ["overcast", "rain", "fog", "storm"] as const;
type ShownKind = (typeof shownKinds)[number];

export interface SkyLayer {
  readonly kind: ShownKind;
  /** From 0 to 1. */
  readonly strength: number;
}

/**
 * The rules change the weather at once, but the eye sees it coming: what was in the air thins out
 * while the next one gathers. So a rain begins with a light drizzle.
 */
export function createSkyChange() {
  let place: string | undefined;
  let seenAt = 0;
  let clock = 0;
  let wetness = 0;
  let amounts: Record<ShownKind, number> = { overcast: 0, rain: 0, fog: 0, storm: 0 };

  return {
    /**
     * What is in the air at this moment of the real clock and how wet the ground looks. The layers
     * thinner than a haze are gone.
     */
    look(
      location: string,
      at: number,
      now: number,
      weather: Weather,
      animated: boolean,
      ground = 0,
    ) {
      const target = (kind: ShownKind) => (weather.kind === kind ? weather.strength / 100 : 0);
      const jump = !animated || place !== location || Math.abs(at - seenAt) > JUMP;
      const step = jump ? 1 : Math.max(0, now - clock) / CHANGE_MS;
      place = location;
      seenAt = at;
      clock = now;
      let changing = false;
      amounts = Object.fromEntries(
        shownKinds.map((kind) => {
          const left = target(kind) - amounts[kind];
          const moved = Math.sign(left) * Math.min(Math.abs(left), step);
          changing ||= Math.abs(left) > step;
          return [kind, amounts[kind] + moved];
        }),
      ) as typeof amounts;
      const layers = shownKinds
        .filter((kind) => amounts[kind] > 0.01)
        .map((kind): SkyLayer => ({ kind, strength: amounts[kind] }));
      const dry = ground - wetness;
      wetness += Math.sign(dry) * Math.min(Math.abs(dry), step);
      changing ||= Math.abs(dry) > step;
      return { layers, changing, wetness };
    },
  };
}

/** The layer that takes the most light away, as the weather for the rules of light. */
export function dimmestLayer(
  content: ContentRegistry,
  layers: readonly SkyLayer[],
): Weather | undefined {
  const loss = ({ kind, strength }: { kind: WeatherKind; strength: number }) =>
    (content.weather?.effects[kind]?.lightLoss ?? 0) * strength;
  const [first] = [...layers].sort((a, b) => loss(b) - loss(a));
  return first && { kind: first.kind, strength: Math.round(first.strength * 100) };
}
