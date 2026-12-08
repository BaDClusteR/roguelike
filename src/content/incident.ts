import type { IncidentContent } from "../sim/world/incident";

export const incidentContent = {
  serviceRoles: ["ventilation", "generator", "storage"],
  patronymics: ["m", "f"].map((gender) =>
    Array.from({ length: 10 }, (_, index) => `incident.patronymic.${gender}.${index}`),
  ),
  everyday: [
    { id: "sickShift", variants: 2 },
    { id: "coverShift", variants: 2 },
    { id: "forgotTools", variants: 2, item: "item.facilityTools" },
    { id: "loan", variants: 2, note: true },
    { id: "lunch", variants: 2, relations: ["friends", "colleagues"] },
    { id: "privateLunch", variants: 4, relations: ["supervision"], private: true },
    { id: "door", variants: 2 },
    { id: "tools", variants: 2, item: "item.facilityTools" },
    { id: "resignation", variants: 2, personnel: true },
    { id: "argument", variants: 2, medium: "pda" },
    { id: "birthday", variants: 2, item: "item.facilityGift" },
  ],
  emergency: [
    { id: "cries", variants: 2 },
    { id: "alarm", variants: 2 },
    { id: "hide", variants: 2 },
    { id: "help", variants: 2 },
    { id: "refuse", variants: 2 },
    { id: "warn", variants: 2 },
  ],
  aid: "item.medkit",
} as const satisfies IncidentContent;
