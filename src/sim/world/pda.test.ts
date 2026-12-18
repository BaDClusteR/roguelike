import { expect, it } from "vitest";
import type { ContentRegistry } from "../templates";
import { testContent } from "../testing/scenario";
import { pdaSitePrefix, repeatablePdaPrefix, wearPdas } from "./pda";
import { pdaDevice } from "./traces";
import type { TraceDocument } from "./traces";

it("keeps open locations distinct and reserves a fresh permutation for each 10,000 repeatable sites", () => {
  const sites = ["valley", "den", "station"].map((id) => ({ id }));
  const story = sites.map(({ id }) => pdaSitePrefix(testContent, "alpha", id, sites));
  expect(new Set(story).size).toBe(sites.length);
  expect(story.every((id) => id >= 10_000 && id < 90_000)).toBe(true);
  expect(pdaSitePrefix(testContent, "alpha", "den", [...sites].reverse())).toBe(story[1]);
  expect(
    pdaSitePrefix(testContent, "alpha", "den", [...sites, { id: "battle", temporary: true }]),
  ).toBe(story[1]);
  const runs = Array.from({ length: 10000 }, (_, i) => repeatablePdaPrefix("alpha", i));
  expect(new Set(runs).size).toBe(runs.length);
  expect(Math.min(...runs)).toBe(90_000);
  expect(Math.max(...runs)).toBe(99_999);
  expect(runs).toContain(repeatablePdaPrefix("alpha", 10000));
  expect(repeatablePdaPrefix("alpha", 10000)).not.toBe(runs[0]);
});

it("gives later visitors a wider range of charges and preserves deterministic device metadata", () => {
  const devices = Array.from(
    { length: 1000 },
    (_, i) => pdaDevice("alpha", String(i), "visitor").charge,
  );
  expect(Math.min(...devices)).toBe(5);
  expect(Math.max(...devices)).toBe(95);
  expect(pdaDevice("alpha", "42", "visitor").charge).toBe(devices[42]);
  expect(pdaDevice("alpha", "42", { facility: "branch", id: "one" }).charge).toBeLessThanOrEqual(
    20,
  );
});

const devices = {
  traces: { documents: { pda: { title: "pda", media: "device", pages: [] } } },
} as unknown as ContentRegistry;

function wearOf(world: number, place: "floor" | "body" | "dropped" | "carried") {
  const document: TraceDocument = { id: "pda.1", template: "pda", device: { charge: 5 } };
  const item = { id: 2, templateId: "item.pda" as const, count: 1, readable: document };
  const position = { x: 1, y: 0 };
  const stained = place === "body" || place === "carried";
  const location = {
    id: "site",
    width: 4,
    entities:
      place === "carried"
        ? { 1: { id: 1, position, actor: { nextActAt: 0 }, inventory: { items: [item] } } }
        : { 2: { id: 2, position, item: { ...item, staff: { facility: "lab", id: "anna" } } } },
    ...(stained && {
      blood: { 1: { color: "blood.red" as const, amount: 5 } },
      corpses: { 3: { position: { x: 2, y: 0 } } },
    }),
    ...(place === "dropped" && {
      facility: {
        traces: {
          routes: [
            { staff: "anna", end: 3, events: [{ kind: "loss" as const, cell: 0, minute: 2 }] },
            { staff: "boris", end: 3, events: [{ kind: "loss" as const, cell: 1, minute: 2 }] },
          ],
        },
      },
    }),
  } as unknown as Parameters<typeof wearPdas>[2];
  wearPdas(devices, `world ${world}`, location);
  const first = document.device?.wear;
  // A second pass over the same map of the same world changes nothing.
  wearPdas(devices, `world ${world}`, location);
  expect(document.device?.wear).toEqual(first);
  return first;
}

it("wears devices by where they ended up: dropped ones crack, those by a body are bloody", () => {
  const places = ["floor", "body", "dropped", "carried"] as const;
  const worlds = Array.from({ length: 600 }, (_, world) => world);
  const share = (place: (typeof places)[number], kind: "blood" | "crack" | "lostKeys") =>
    worlds.filter((world) => wearOf(world, place)?.[kind] !== undefined).length / worlds.length;
  expect(share("dropped", "crack")).toBeGreaterThan(0.42);
  expect(share("dropped", "crack")).toBeLessThan(0.58);
  expect(share("dropped", "lostKeys")).toBeGreaterThan(0.5);
  expect(share("floor", "crack")).toBeLessThan(0.14);
  expect(share("floor", "lostKeys")).toBeLessThan(0.28);
  expect(share("floor", "blood")).toBe(0);
  expect(share("dropped", "blood")).toBe(0);
  expect(share("body", "blood")).toBeGreaterThan(0.5);
  expect(share("body", "blood")).toBeLessThan(0.7);
  // The living keep their devices clean and mostly whole, even when standing in blood.
  expect(share("carried", "blood")).toBe(0);
  expect(share("carried", "crack")).toBeLessThan(0.08);
  expect(wearOf(7, "dropped")).toEqual(wearOf(7, "dropped"));
});
