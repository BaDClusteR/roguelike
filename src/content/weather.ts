import { TICKS_PER_MINUTE } from "../sim/core/time";
import type { ContentRegistry } from "../sim/templates";
import type { WeatherRules } from "../sim/world/weather";

export const weather: WeatherRules = {
  interval: 6 * 60 * TICKS_PER_MINUTE,
  start: "overcast",
  // The sky has been closed for years: nothing leads to "clear", so it never comes by itself.
  transitions: {
    clear: { clear: 0, overcast: 71, rain: 18, fog: 9, storm: 2 },
    overcast: { clear: 0, overcast: 71, rain: 18, fog: 9, storm: 2 },
    rain: { clear: 0, overcast: 49, rain: 36, fog: 5, storm: 10 },
    fog: { clear: 0, overcast: 55, rain: 8, fog: 37, storm: 0 },
    storm: { clear: 0, overcast: 0, rain: 82, fog: 0, storm: 18 },
  },
  effects: {
    overcast: { lightLoss: 14 },
    rain: { sightLoss: 15, noiseLoss: 1 },
    fog: { sightLoss: 45 },
    storm: { lightLoss: 30, noiseLoss: 3, travelExtra: 25 },
  },
};

// Insides of the settlement houses, without their walls: the fire room, the shop, the warehouse.
export const roofs: ContentRegistry["roofs"] = {
  "location.settlement": [
    { x: 11, y: 13, width: 5, height: 3 },
    { x: 20, y: 9, width: 4, height: 4 },
    { x: 28, y: 2, width: 4, height: 4 },
  ],
};
