import type { TraceDocumentTemplate } from "../../sim/world/traces";

/** What can be found and read; the words are in ru.ts. */
export const documents: Record<string, TraceDocumentTemplate> = {
  incidentPda: { title: "incident.pda", media: "device", pages: ["incident.empty"] },
  raiderPda: {
    title: "incident.raiders.pda",
    media: "device",
    casing: "raider",
    pages: ["incident.empty"],
  },
  incidentLog: { title: "incident.log", media: "device", pages: ["incident.empty"] },
  incidentDebt: {
    title: "incident.debt.title",
    media: "paper",
    pages: ["incident.debt.body"],
    params: { staff: "staff" },
  },
  shiftDevice: {
    title: "trace.item.device",
    media: "device",
    pages: ["trace.shift.device.note"],
    params: { staff: "staff" },
  },
  containmentAlarm: {
    title: "trace.containment.title",
    media: "device",
    pages: ["trace.containment.report"],
    params: { room: "room" },
  },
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
  codeRoom: {
    title: "trace.pattern.code.title",
    media: "paper",
    pages: ["trace.pattern.code.room"],
    params: { code: "code", room: "room" },
  },
  /** A code with the name of an authored place, which has no room role. */
  codePlace: {
    title: "trace.pattern.code.title",
    media: "paper",
    pages: ["trace.pattern.code.place"],
    params: { code: "code", place: "holder" },
  },
  codeChanged: {
    title: "trace.pattern.code.title",
    media: "device",
    pages: ["trace.pattern.code.changed"],
    params: { code: "code", oldCode: "oldCode" },
  },
};

export function alternatives(id: string, sources: TraceDocumentTemplate["params"]) {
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
