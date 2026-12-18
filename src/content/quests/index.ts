import type { ContentRegistry } from "../../sim/templates";
import * as delivery from "./delivery";
import * as technician from "./technician";

export const questTags = { technician: technician.target, contact: delivery.target } as const;

export const quests = {
  "quest.delivery": delivery.delivery,
  "quest.technician": technician.technician,
} as const satisfies NonNullable<ContentRegistry["quests"]>;

export const questTexts = { ...delivery.texts, ...technician.texts } as const;
