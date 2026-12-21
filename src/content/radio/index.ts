import type { RadioRules } from "../../sim/rules/radio";

/*
 * What can be heard on the radio. Long waves go through the ground, though worse and worse, short
 * ones hardly get under the floor, and ultra short ones need an open sky and a station nearby.
 */
export const radio = {
  bands: [
    {
      id: "long",
      from: 150,
      step: 2,
      steps: 128,
      marks: [150, 200, 250, 300, 350, 400],
      depth: [100, 70, 45, 20],
    },
    {
      id: "short",
      from: 4000,
      step: 50,
      steps: 160,
      marks: [4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000],
      depth: [100, 14],
    },
    {
      id: "ultra",
      from: 66000,
      step: 50,
      steps: 160,
      marks: [66000, 67000, 68000, 69000, 70000, 71000, 72000, 73000, 74000],
      depth: [100],
    },
  ],
  stations: [
    // 234 kHz
    { ...words("weather"), band: "long", at: 42, width: 7, place: { x: 33, y: 3 } },
    // 330 kHz
    { ...words("beacon"), band: "long", at: 90, width: 7, place: { x: 4, y: 20 } },
    // 6.20 MHz
    {
      ...words("numbers"),
      band: "short",
      at: 44,
      width: 5,
      place: { x: 38, y: 18 },
      hours: hours(22, 4),
    },
    // 9.55 MHz
    {
      ...words("concert"),
      band: "short",
      at: 111,
      width: 6,
      place: { x: 34, y: 8 },
      radius: 24,
      hours: hours(18, 24),
    },
    // 71.30 MHz
    {
      ...words("convoy"),
      band: "ultra",
      at: 106,
      width: 5,
      place: { site: "site.depot" },
      radius: 5,
      hours: hours(5, 22),
    },
    // 68.40 MHz
    {
      ...words("pass"),
      band: "ultra",
      at: 48,
      width: 5,
      place: { site: "site.settlement" },
      radius: 4,
      hours: hours(7, 23),
    },
    // 276 kHz: the weather service of the pass reads a forecast every hour.
    {
      ...words("forecast"),
      band: "long",
      at: 63,
      width: 6,
      place: { x: 30, y: 12 },
      forecast: true,
    },
  ],
} as const satisfies RadioRules;

function words<Name extends string>(name: Name) {
  return {
    id: `radio.${name}`,
    nameKey: `radio.${name}.name`,
    textKey: `radio.${name}.text`,
    thoughtKey: `radio.${name}.thought`,
    noteKey: `radio.${name}.note`,
  } as const;
}

/** On the air from one hour to another, over midnight too. */
function hours(from: number, to: number) {
  return { from: from * 60, to: (to % 24) * 60 };
}
