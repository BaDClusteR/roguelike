import { expect, it } from "vitest";
import { generatedDungeons } from "../content/dungeons";
import { depotContent } from "../content/depot";
import { cellIndex } from "../sim/core/grid";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { RETURN_VISIT } from "../sim/world/generators/route";
import { cardinalCells } from "../sim/world/generators/sections";

it.each(["alpha", "beta", "control"])(
  "measures every lab floor through the powered exit for %s",
  (seed) => {
    const preview = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", seed);
    for (const depth of preview.depths) {
      const floor = preview.floor(depth)!;
      const { definition, route, facility } = floor;
      const { source, entry, exits } = definition;
      const exit = exits.find((e) => e.kind === "down") ?? exits.find((e) => e.kind === "lift")!;
      const finish = facility?.traces?.departure ?? cellIndex(exit.position, source.width);
      expect(route?.path[0]).toBe(cellIndex(entry, source.width));
      expect(route?.path.at(-1)).toBe(finish);
      for (const [i, cell] of route!.path.entries()) {
        if (i > 0) {
          expect(cardinalCells(source, cell)).toContain(route!.path[i - 1]);
        }
        expect(route!.distance[cell]).toBe(0);
      }
      if (depth === 4) {
        const control = Object.values(floor.entities).find((e) => e.controls?.circuit === "main")!;
        expect(route?.controls).toContain(cellIndex(control.position!, source.width));
      }
    }
  },
);

it("can leave main-circuit rooms empty without changing their layout or dependencies", () => {
  function roll(rewardPercent: number) {
    const content = {
      ...depotContent,
      facilities: depotContent.facilities.map((facility) => ({
        ...facility,
        lift: "lift" in facility ? { ...facility.lift, rewardPercent } : undefined,
      })),
    };
    const floor = prepareDungeonPreviews(content, generatedDungeons, "lab", "alpha").floor(1)!;
    const rewards = Object.values(floor.entities).filter((entity) => {
      const cell = cellIndex(entity.position!, floor.definition.source.width);
      if (floor.route!.distance[cell] !== RETURN_VISIT) {
        return false;
      }
      return [entity.item, ...(entity.inventory?.items ?? [])].some(
        (item) =>
          item && floor.theme.loot.some((loot) => !loot.reserved && loot.id === item.templateId),
      );
    });
    return { floor, rewards };
  }
  const empty = roll(0);
  const stocked = roll(100);
  expect(empty.floor.route!.distance).toContain(RETURN_VISIT);
  expect(empty.floor.route!.path).toEqual(stocked.floor.route!.path);
  expect(empty.floor.doors).toEqual(stocked.floor.doors);
  expect(stocked.rewards.length).toBeGreaterThan(empty.rewards.length);
});
