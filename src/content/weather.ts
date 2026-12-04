import { TICKS_PER_MINUTE } from "../sim/core/time";
import type { WeatherRules } from "../sim/world/weather";

export const weather: WeatherRules = {
  interval: 6 * 60 * TICKS_PER_MINUTE,
  transitions: {
    clear: { clear: 73, overcast: 13, rain: 7, fog: 7, storm: 0 },
    overcast: { clear: 39, overcast: 34, rain: 16, fog: 9, storm: 2 },
    rain: { clear: 22, overcast: 29, rain: 34, fog: 5, storm: 10 },
    fog: { clear: 38, overcast: 15, rain: 8, fog: 39, storm: 0 },
    storm: { clear: 0, overcast: 0, rain: 82, fog: 0, storm: 18 },
  },
  effects: {
    overcast: { lightLoss: 14 },
    rain: { sightLoss: 15, noiseLoss: 1 },
    fog: { sightLoss: 45 },
    storm: { lightLoss: 30, noiseLoss: 3, travelExtra: 25 },
  },
};
