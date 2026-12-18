import type { CreatureTemplate } from "../../sim/templates";

/** An ordinary human from the settlement: everyone here starts from this and changes what differs. */
export const person = {
  body: "body.human",
  bedding: true,
  faction: "faction.settlers",
  brain: "brain.settler",
  speed: 100,
  sightRadius: 8,
  maxHp: 12,
  xp: 25,
  blood: { color: "blood.red" },
  stats: { strength: 5, dexterity: 5, intelligence: 5, armor: 0 },
  naturalWeapon: { dice: [1, 3], verbKey: "verb.hit" },
} as const satisfies Omit<CreatureTemplate, "id" | "nameKey" | "glyph">;
