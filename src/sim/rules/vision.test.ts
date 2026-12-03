import { expect, it } from "vitest";
import { cellIndex } from "../core/grid";
import { asciiStart, testContent } from "../testing/scenario";
import { SMOKE_DURATION } from "./smoke";
import { locationVision } from "./vision";

it("attenuates each ray by the accumulated density it crosses and recovers as the smoke clears", () => {
  const { location } = asciiStart(
    Array.from({ length: 9 }, (_, y) => (y === 4 ? "...@........." : ".............")),
  );
  const eye = { x: 3, y: 4 };
  const east = { x: 9, y: 4 };
  const west = { x: 0, y: 4 };
  const northEast = { x: 8, y: 1 };
  location.smoke = {};
  for (let x = 4; x <= 8; x += 1) {
    location.smoke[cellIndex({ x, y: 4 }, location.width)] = {
      density: 100,
      until: SMOKE_DURATION,
    };
  }
  const dense = locationVision(testContent, location, eye, 8, 0);
  expect(dense.distanceAt(east)).toBe(18.5);
  expect(dense.canSee(east)).toBe(false);
  expect(dense.canSee(west)).toBe(true);
  expect(dense.canSee(northEast)).toBe(true);
  const inside = locationVision(testContent, location, { x: 4, y: 4 }, 8, 0);
  expect(inside.distanceAt(west)).toBe(5.25);
  expect(inside.canSee(east)).toBe(false);
  expect(inside.canSee(west)).toBe(true);
  expect(locationVision(testContent, location, eye, 8, SMOKE_DURATION / 2).distanceAt(east)).toBe(
    12.25,
  );
  const dissipated = locationVision(testContent, location, eye, 8, SMOKE_DURATION);
  expect(dissipated.canSee(east)).toBe(true);
  expect(dissipated.distanceAt(east)).toBe(6);
});
