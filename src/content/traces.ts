import type { TraceSite, TracesContent } from "../sim/world/traces";
import type { ContentRegistry } from "../sim/templates";
import { incidentContent } from "./letters";
import { alternatives, documents } from "./letters/documents";
import { dutyNames, staffNames } from "./names";

const workRoles = [
  "laboratory",
  "office",
  "server",
  "generator",
  "switchboard",
  "guard",
  "bridge",
  "hold",
];

const ship = { facility: "ship", levels: [1] };
const research = { facility: "research", levels: [1, 2, 3, 4] };
const anchor = [research, ship];
function fragments(id: "shift" | "outage") {
  return ["a", "b", "c"].map((part, index) => ({
    id: part,
    document: id + part.toUpperCase(),
    targets: anchor,
    entry: `trace.finding.${id}.${part}`,
    ...(index && { after: ["a", "b"][index - 1] }),
  }));
}

export const traceContent: TracesContent = {
  incident: incidentContent,
  shiftNames: staffNames,
  names: dutyNames,
  materials: {
    sign: "object.staffSign",
    remains: "object.staffRemains",
    corpse: "object.corpse",
    locker: "object.staffLocker",
    badgeBox: "object.badgeBox",
    safe: "object.staffSafe",
    wreckage: "object.traceWreckage",
    barricade: "object.traceBarricade",
    papers: { paper: "item.fieldNote", device: "item.dutyPda" },
    badge: "item.staffBadge",
    keycard: "item.accessCard",
    loot: "item.cannedFood",
    bed: "object.bed",
    debris: 24,
    charred: 25,
    terminal: "terminal.staffDesk",
  },
  documents,
  scenes: {
    unfinished: {
      once: "world",
      targets: [
        { ...research, levels: [1, 2], role: "office" },
        { ...ship, role: "cabin" },
      ],
      document: "sceneDesk",
      object: "object.traceWreckage",
    },
    lastCall: {
      once: "world",
      targets: [
        { ...research, levels: [1, 2, 3], role: "server" },
        { ...ship, role: "bridge" },
      ],
      document: "sceneCall",
    },
    headcount: {
      once: "world",
      targets: [
        { ...research, levels: [1, 2], role: "guard" },
        { ...ship, role: "hold" },
      ],
      document: "sceneEvac",
    },
  },
  stories: {
    outage: {
      name: "trace.story.outage.title",
      fragments: fragments("outage"),
      staffJob: "trace.job.engineer",
      effects: [
        { type: "setFlag", key: "story.outage.complete", value: true },
        { type: "giveXp", amount: 25 },
      ],
    },
    shift: {
      name: "trace.story.shift.title",
      fragments: fragments("shift"),
      staffJob: "trace.job.supervisor",
      effects: [
        { type: "setFlag", key: "story.shift.complete", value: true },
        { type: "giveXp", amount: 25 },
      ],
    },
  },
  patterns: {
    responsible: {
      kind: "responsible",
      barriers: ["code", "key", "power"],
      holders: ["remains", "locker", "device", "staff", "safe"],
      clues: ["paper", "device"],
      turns: ["changedCode", "movedHolder"],
      texts: alternatives("responsible", { holder: "holder", room: "room" }),
    },
    loop: {
      kind: "loop",
      barriers: ["power"],
      holders: ["safe"],
      clues: ["paper"],
      texts: alternatives("loop", {}),
      rewards: ["lift", "exit", "none"],
    },
    cache: {
      kind: "cache",
      barriers: ["key"],
      holders: ["locker"],
      clues: ["paper", "device"],
      texts: alternatives("cache", { room: "room" }),
    },
    power: {
      kind: "power",
      barriers: ["power"],
      holders: ["device"],
      clues: ["paper", "device"],
      texts: alternatives("power", {}),
    },
  },
};

const staff: NonNullable<TraceSite["staff"]> = [
  {
    title: "trace.job.engineer",
    badgeRoles: ["generator", "switchboard", "laboratory", "server", "office", "storage"],
    count: 1,
    clearance: 2,
    workRoles: ["generator", "switchboard", "laboratory", ...workRoles],
    fates: ["died", "barricaded"],
  },
  {
    title: "trace.job.supervisor",
    badgeRoles: ["bridge", "office", "guard", "laboratory", "server", "storage"],
    count: 1,
    clearance: 3,
    workRoles: ["bridge", "office", "guard", ...workRoles],
    fates: ["left", "wanders"],
  },
  {
    title: "trace.job.medic",
    badgeRoles: ["infirmary"],
    count: 1,
    clearance: 1,
    workRoles: ["infirmary", ...workRoles],
    fates: ["died", "wanders"],
  },
];

const technicalAccess = ["generator", "switchboard", "storage"];
const supportStaff = [
  { title: "trace.shift.support.maintenance", rank: 2, badgeRoles: technicalAccess },
  { title: "trace.shift.support.cleaning", rank: 1, badgeRoles: [] },
  { title: "trace.shift.support.electrical", rank: 2, badgeRoles: technicalAccess },
];
export const supportJobs = supportStaff.map(({ title }) => title);

const labAccess = ["office", "laboratory", "storage"];
const labSystemsAccess = [...labAccess, "server"];
const labStaff = [
  { job: "junior", rank: 1, badgeRoles: [] },
  { job: "researcher", rank: 2, badgeRoles: labAccess },
  { job: "senior", rank: 3, badgeRoles: labSystemsAccess },
  { job: "lead", rank: 4, badgeRoles: labSystemsAccess },
  { job: "chemist", rank: 2, badgeRoles: labAccess },
  { job: "engineer", rank: 2, badgeRoles: labSystemsAccess },
];

export const researchTraces: TraceSite = {
  staff: [
    ...staff,
    ...labStaff.map(({ job, rank, badgeRoles }): NonNullable<TraceSite["staff"]>[number] => ({
      title: `trace.shift.job.${job}`,
      badgeRoles,
      count: 0,
      clearance: 1,
      rank,
      workRoles: [...workRoles, "lockerRoom", "mess", "ventilation", "storage"],
      fates: ["died", "left", "wanders"],
    })),
    ...[1, 2, 3, 4].map((depth): NonNullable<TraceSite["staff"]>[number] => ({
      title: `trace.shift.guard.${depth}`,
      badgeRoles: ["guard", "armory", "office"],
      count: 0,
      clearance: 2,
      rank: 1,
      workRoles: ["guard", "armory", "office", "switchboard", "generator", "lockerRoom"],
      fates: ["died", "left", "wanders"],
    })),
    ...supportStaff.map((job) => ({
      ...job,
      count: 0,
      clearance: 1,
      workRoles: ["generator", "switchboard", "ventilation", "storage", "serviceLockerRoom"],
      fates: ["died", "left", "wanders"] as const,
    })),
    {
      title: "trace.shift.job.medic",
      badgeRoles: ["infirmary"],
      count: 0,
      clearance: 1,
      rank: 2,
      workRoles: ["infirmary"],
      fates: ["died", "left", "wanders"],
    },
  ],
  cabinRole: "cabin",
  desk: "object.facilityConsole",
  sceneLimit: 2,
  patterns: ["responsible", "loop", "cache", "power"],
  events: [
    { kind: "breach", count: 1 },
    { kind: "barricade", count: 1 },
    { kind: "looting", count: 2 },
    { kind: "nest", count: 1 },
    { kind: "blackout", count: 1 },
  ],
};
export const shipTraces: TraceSite = {
  ...researchTraces,
  staff,
  events: [
    { kind: "breach", count: 1 },
    { kind: "looting", count: 2 },
    { kind: "blackout", count: 1 },
  ],
};
export const traceObjects = {
  "object.staffSign": { nameKey: "trace.object.sign", glyph: { ch: "▤", fg: "metal" }, do: [] },
  "object.staffRemains": {
    nameKey: "trace.object.remains",
    glyph: { ch: "†", fg: "corpse" },
    do: [],
  },
  "object.corpse": {
    nameKey: "trace.object.corpse",
    glyph: { ch: "†", fg: "corpse" },
    do: [],
  },
  "object.badgeBox": {
    nameKey: "ui.box.name",
    glyph: { ch: "▤", fg: "badgeLock" },
    bump: true,
    do: [],
  },
  "object.staffLocker": {
    nameKey: "trace.object.locker",
    glyph: { ch: "▥", fg: "metal" },
    bump: true,
    do: [],
  },
  "object.staffSafe": {
    nameKey: "trace.object.safe",
    glyph: { ch: "▣", fg: "metal" },
    bump: true,
    solid: true,
    do: [],
  },
  "object.traceWreckage": {
    nameKey: "trace.object.wreckage",
    glyph: { ch: "≈", fg: "soot" },
    do: [],
  },
  "object.traceBarricade": {
    nameKey: "trace.object.barricade",
    glyph: { ch: "╳", fg: "metal" },
    do: [],
  },
} as const satisfies ContentRegistry["objects"];

export const traceItems = {
  "item.fieldNote": {
    id: "item.fieldNote",
    nameKey: "trace.item.paper",
    kind: "misc",
    stackable: false,
    descriptionKey: "trace.item.description",
    weight: 5,
    glyph: { ch: "?", fg: "item" },
  },
  "item.dutyPda": {
    id: "item.dutyPda",
    nameKey: "trace.item.device",
    kind: "misc",
    stackable: false,
    descriptionKey: "trace.item.description",
    weight: 115,
    glyph: { ch: "?", fg: "tech" },
  },
  "item.badgeCopier": {
    id: "item.badgeCopier",
    nameKey: "trace.item.copier",
    descriptionKey: "trace.item.copier.description",
    kind: "misc",
    badgeCopier: true,
    stackable: false,
    weight: 150,
    glyph: { ch: "▣", fg: "badgeLock" },
  },
  "item.staffBadge": {
    id: "item.staffBadge",
    nameKey: "trace.item.badge",
    kind: "misc",
    stackable: false,
    descriptionKey: "trace.item.description",
    weight: 5,
    glyph: { ch: ":", fg: "item" },
  },
  "item.facilityTools": {
    id: "item.facilityTools",
    nameKey: "incident.item.tools",
    kind: "misc",
    stackable: false,
    descriptionKey: "incident.item.tools.description",
    weight: 650,
    glyph: { ch: "/", fg: "item" },
  },
  "item.facilityGift": {
    id: "item.facilityGift",
    nameKey: "incident.item.gift",
    kind: "misc",
    stackable: false,
    descriptionKey: "incident.item.gift.description",
    weight: 80,
    glyph: { ch: "*", fg: "item" },
  },
  "item.accessCard": {
    id: "item.accessCard",
    nameKey: "trace.item.card",
    kind: "misc",
    stackable: false,
    descriptionKey: "trace.item.description",
    weight: 5,
    glyph: { ch: ":", fg: "tech" },
  },
} as const satisfies ContentRegistry["items"];

export const staffTerminals = {
  "terminal.incidentEngineering": { nameKey: "incident.engineering", mail: [], actions: [] },
  "terminal.incidentMedical": { nameKey: "incident.medical", mail: [], actions: [] },
  "terminal.incidentStock": { nameKey: "incident.stock", mail: [], actions: [] },
  "terminal.incidentJournal": {
    nameKey: "incident.securityJournal",
    mail: [],
    actions: [],
    durability: 5,
    chronological: true,
  },
  "terminal.surveillance": {
    nameKey: "surveillance.monitor",
    mail: [],
    actions: [],
    durability: 5,
    surveillance: true,
  },
  "terminal.incidentDesk": { nameKey: "trace.terminal.title", mail: [], actions: [] },
  "terminal.staffDesk": {
    nameKey: "trace.terminal.title",
    mail: [
      {
        id: "handover",
        personal: true,
        senderKey: "trace.terminal.sender",
        subjectKey: "trace.terminal.subject",
        textKey: "trace.terminal.body",
        date: { year: 2128, month: 6, day: 13, hour: 17, minute: 35 },
      },
    ],
    actions: [],
  },
} as const satisfies ContentRegistry["terminals"];
