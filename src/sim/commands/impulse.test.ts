import { expect, it } from "vitest";
import { Rng } from "../core/rng";
import { createState } from "../state/create-state";
import { SpatialIndex } from "../state/spatial-index";
import type { ContentRegistry } from "../templates";
import { rangedContent } from "../testing/ranged";
import { asciiStart, testLegend } from "../testing/scenario";
import { applyImpulse } from "./impulse";

it("spends force on mass and terrain and stops at a wall", () => {
  const content: ContentRegistry = {
    ...rangedContent,
    tiles: [
      ...rangedContent.tiles,
      { id: "tile.debris", passable: true, transparent: true, drag: 12 },
    ],
    creatures: {
      ...rangedContent.creatures,
      "creature.normal": { ...rangedContent.creatures["creature.normal"], mass: 6000 },
    },
  };
  const start = asciiStart(["@.N...#.", "..N:...."], { ...testLegend, ":": { tile: 3 } });
  const state = createState(content, "impulse", start);
  const spatial = new SpatialIndex(state.location);
  const rng = new Rng(state.core.rng);
  const push = (id: number, y: number) =>
    applyImpulse(state, content, spatial, state.location.entities[id]!, { x: 0, y }, 29, rng);
  push(2, 0);
  push(3, 1);
  expect(state.location.entities[2]?.position).toEqual({ x: 5, y: 0 });
  expect(state.location.entities[3]?.position).toEqual({ x: 3, y: 1 });
  expect(spatial.actorAt({ x: 5, y: 0 })).toBe(2);
});

it("reflects a fast item off a wall and leaves a slow item at the point of contact", () => {
  const throwItem = (force: number) => {
    const state = createState(rangedContent, "bounce", asciiStart(["@....#."]));
    const item = {
      id: 2,
      position: { x: 3, y: 0 },
      item: { id: 2, templateId: "item.round", count: 1 },
    } as const;
    const entity = { ...item };
    state.location.entities[2] = entity;
    applyImpulse(
      state,
      rangedContent,
      new SpatialIndex(state.location),
      entity,
      { x: 0, y: 0 },
      force,
      new Rng(state.core.rng),
    );
    return entity.position;
  };
  expect(throwItem(60)).toEqual({ x: 2, y: 0 });
  expect(throwItem(20)).toEqual({ x: 4, y: 0 });
});
