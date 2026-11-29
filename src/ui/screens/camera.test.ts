import { expect, it } from "vitest";
import { followCamera } from "./camera";

it("centers on the hero initially and follows within the margin", () => {
  const world = { width: 132, height: 64 };
  const view = { width: 78, height: 16 };
  const initial = followCamera(undefined, world, view, { x: 60, y: 30 });
  expect(initial).toEqual({ x: 21, y: 22 });
  expect(followCamera(initial, world, view, { x: 64, y: 31 })).toEqual(initial);
  expect(followCamera(initial, world, view, { x: 96, y: 35 })).toEqual({ x: 25, y: 26 });
  expect(followCamera(initial, world, view, { x: 24, y: 25 })).toEqual({ x: 18, y: 19 });
});

it("clamps both edges and centers a smaller map in a larger viewport", () => {
  const world = { width: 132, height: 64 };
  const view = { width: 78, height: 16 };
  expect(followCamera(undefined, world, view, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  expect(followCamera(undefined, world, view, { x: 131, y: 63 })).toEqual({ x: 54, y: 48 });
  expect(
    followCamera({ x: 54, y: 48 }, world, { width: 148, height: 88 }, { x: 90, y: 50 }),
  ).toEqual({ x: -8, y: -12 });
});
