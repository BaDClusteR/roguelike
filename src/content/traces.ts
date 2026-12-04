import type { TraceDocumentTemplate, TraceSite, TracesContent } from "../sim/world/traces";
import type { ContentRegistry } from "../sim/templates";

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
const documents: Record<string, TraceDocumentTemplate> = {
  placard: {
    title: "trace.badge.title",
    media: "paper",
    pages: ["trace.placard"],
    params: { staff: "staff", job: "job", room: "room" },
  },
  badge: {
    title: "trace.badge.title",
    media: "paper",
    pages: ["trace.badge"],
    params: { staff: "staff", job: "job" },
  },
  sceneDesk: { title: "trace.scene.desk.title", media: "paper", pages: ["trace.scene.desk"] },
  sceneCall: {
    title: "trace.scene.call.title",
    media: "device",
    pages: ["trace.scene.call", "trace.scene.call.end"],
  },
  sceneEvac: { title: "trace.scene.evac.title", media: "paper", pages: ["trace.scene.evac"] },
  outageA: {
    title: "trace.story.outage.title",
    media: "paper",
    pages: ["trace.story.outage.a"],
    params: { staff: "staff", job: "job" },
  },
  outageB: {
    title: "trace.story.outage.title",
    media: "device",
    pages: ["trace.story.outage.b"],
    params: { staff: "staff" },
  },
  outageC: {
    title: "trace.story.outage.title",
    media: "paper",
    pages: ["trace.story.outage.c"],
    params: { staff: "staff" },
  },
  shiftA: {
    title: "trace.story.shift.title",
    media: "paper",
    pages: ["trace.story.shift.a"],
    params: { staff: "staff", job: "job" },
  },
  shiftB: {
    title: "trace.story.shift.title",
    media: "device",
    pages: ["trace.story.shift.b"],
    params: { staff: "staff" },
  },
  shiftC: {
    title: "trace.story.shift.title",
    media: "paper",
    pages: ["trace.story.shift.c"],
    params: { staff: "staff" },
  },
  departure: {
    title: "trace.pattern.loop.title",
    media: "paper",
    pages: ["trace.pattern.departure"],
  },
  code: {
    title: "trace.pattern.code.title",
    media: "paper",
    pages: ["trace.pattern.code"],
    params: { code: "code" },
  },
  codeChanged: {
    title: "trace.pattern.code.title",
    media: "device",
    pages: ["trace.pattern.code.changed"],
    params: { code: "code", oldCode: "oldCode" },
  },
};

function alternatives(id: string, sources: TraceDocumentTemplate["params"]) {
  return Array.from({ length: 5 }, (_, i) => {
    const key = `${id}.${i + 1}`;
    documents[key] = {
      title: `trace.pattern.${id}.title`,
      media: i % 2 ? "device" : "paper",
      pages: [`trace.pattern.${key}`],
      params: sources,
    };
    return key;
  });
}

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
  names: [
    {
      first: ["trace.name.ilya", "trace.name.pavel", "trace.name.anton"],
      last: ["trace.surname.rybin", "trace.surname.savin", "trace.surname.volkov"],
    },
    {
      first: ["trace.name.nina", "trace.name.vera", "trace.name.lida"],
      last: ["trace.surname.rybina", "trace.surname.savina", "trace.surname.volkova"],
    },
  ],
  materials: {
    sign: "object.staffSign",
    remains: "object.staffRemains",
    locker: "object.staffLocker",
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
      clues: ["paper", "device", "sign"],
      turns: ["changedCode", "movedHolder"],
      texts: alternatives("responsible", { holder: "holder", room: "room" }),
    },
    loop: {
      kind: "loop",
      barriers: ["power"],
      holders: ["safe"],
      clues: ["sign", "paper"],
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
      clues: ["paper", "sign"],
      texts: alternatives("power", {}),
    },
  },
};

const staff: NonNullable<TraceSite["staff"]> = [
  {
    title: "trace.job.engineer",
    count: 1,
    clearance: 2,
    workRoles: ["generator", "switchboard", "laboratory", ...workRoles],
    fates: ["died", "barricaded"],
  },
  {
    title: "trace.job.supervisor",
    count: 1,
    clearance: 3,
    workRoles: ["bridge", "office", "guard", ...workRoles],
    fates: ["left", "wanders"],
  },
  {
    title: "trace.job.medic",
    count: 1,
    clearance: 1,
    workRoles: ["infirmary", ...workRoles],
    fates: ["died", "wanders"],
  },
];

export const researchTraces: TraceSite = {
  staff,
  cabinRole: "cabin",
  desk: "object.facilityConsole",
  sceneLimit: 2,
  patterns: ["responsible", "loop", "cache", "power"],
  events: [
    { kind: "fire", count: 1 },
    { kind: "breach", count: 1 },
    { kind: "barricade", count: 1 },
    { kind: "looting", count: 2 },
    { kind: "nest", count: 1 },
    { kind: "blackout", count: 1 },
  ],
};
export const shipTraces: TraceSite = {
  ...researchTraces,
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
    glyph: { ch: "%", fg: "lurk" },
    do: [],
  },
  "object.staffLocker": { nameKey: "trace.object.locker", glyph: { ch: "▥", fg: "metal" }, do: [] },
  "object.staffSafe": { nameKey: "trace.object.safe", glyph: { ch: "▣", fg: "metal" }, do: [] },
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
  "item.staffBadge": {
    id: "item.staffBadge",
    nameKey: "trace.item.badge",
    kind: "misc",
    stackable: false,
    descriptionKey: "trace.item.description",
    weight: 5,
    glyph: { ch: ":", fg: "item" },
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
