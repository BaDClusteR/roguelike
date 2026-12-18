import { expect, it } from "vitest";
import type { LogEntry } from "../../sim/events/log";
import { foldLog } from "./log-entry";

const entry = (change: Partial<LogEntry> = {}): LogEntry => ({
  key: "log.itemPickedUp",
  params: { item: { kind: "nounKey", key: "item.knife.name" } },
  at: 0,
  kind: "find",
  place: "location.depot.name",
  ...change,
});

it("folds the same message in a row and keeps the time of the last one", () => {
  const lines = foldLog([entry(), entry({ at: 100 }), entry({ at: 200 })], true);
  expect(lines).toEqual([{ entry: entry({ at: 200 }), count: 3 }]);
});

it("keeps apart messages that differ in anything but time", () => {
  const changes: Partial<LogEntry>[] = [
    { key: "log.actorMoved" },
    { kind: "quest" },
    { place: "location.ship.name" },
    { params: { item: { kind: "nounKey", key: "item.jacket.name" } } },
  ];
  for (const change of changes) {
    expect(foldLog([entry(), entry(change), entry()], true).map(({ count }) => count)).toEqual([1, 1, 1]);
  }
});

it("keeps every message on its own line while folding is off", () => {
  expect(foldLog([entry(), entry({ at: 100 })]).map(({ count }) => count)).toEqual([1, 1]);
});
