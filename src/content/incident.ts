import type { IncidentContent } from "../sim/world/incident";

export const incidentContent = {
  raiders: {
    names: Array.from({ length: 20 }, (_, index) => `incident.raiders.name.${index}`),
    remains: "creature.bandit",
  },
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
  workstations: [
    {
      terminal: "terminal.incidentEngineering",
      roles: ["switchboard", "generator"],
      zone: "technical",
      job: "trace.shift.support.electrical",
      subject: "incident.engineering.subject",
      records: ["incident.engineering.0", "incident.engineering.1", "incident.engineering.2"],
      reports: true,
    },
    {
      terminal: "terminal.incidentMedical",
      roles: ["infirmary"],
      job: "trace.shift.job.medic",
      subject: "incident.medical.subject",
      records: ["incident.medical.0", "incident.medical.1", "incident.medical.2"],
    },
    {
      terminal: "terminal.incidentStock",
      roles: ["storage"],
      zone: "technical",
      job: "trace.shift.support.maintenance",
      subject: "incident.stock.subject",
      records: ["incident.stock.0", "incident.stock.1", "incident.stock.2"],
    },
  ],
} as const satisfies IncidentContent;
