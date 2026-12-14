import { expect, it } from "vitest";
import { raiderPda, raiderVisits } from "./raiders";

const date = { year: 2100, month: 3, day: 10, hour: 12, minute: 20 };
const names = Array.from({ length: 20 }, (_, index) => `incident.raider.${index}`);
const floors = ["upper", "lower"];

it("plans visits for the whole complex, years apart, and keeps the thread on each PDA", () => {
  let largest = 0;
  for (let seed = 0; seed < 30; seed += 1) {
    const make = (year: number) => raiderVisits(String(seed), date, year, floors, names);
    expect(make(2105)).toEqual([]);
    expect(make(2109).length).toBeLessThanOrEqual(1);
    const visits = make(2126);
    expect(visits).toEqual(make(2126));
    largest = Math.max(largest, visits.length);
    let previous = date.year;
    for (const visit of visits) {
      expect(visit.date.year - previous).toBeGreaterThanOrEqual(5);
      expect(visit.date.year - previous).toBeLessThanOrEqual(6);
      expect(visit.date.year).toBeLessThan(2126);
      expect(visit.members.length).toBeGreaterThanOrEqual(2);
      expect(visit.members.length).toBeLessThanOrEqual(4);
      expect(visit.members.some(({ outcome }) => outcome !== "escaped")).toBe(true);
      expect(floors).toContain(visit.level);
      expect(raiderPda(visit, 0).dispatches).toEqual(raiderPda(visit, 1).dispatches);
      expect(new Set(raiderPda(visit, 0).dispatches?.map(({ senderKey }) => senderKey)).size).toBe(
        visit.members.length,
      );
      previous = visit.date.year;
    }
  }
  expect(largest).toBe(3);
});
