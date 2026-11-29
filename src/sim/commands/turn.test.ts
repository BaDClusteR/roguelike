import { expect, it } from "vitest";
import { nextActor } from "../core/time";
import { createState } from "../state/create-state";
import { SpatialIndex } from "../state/spatial-index";
import { asciiStart, testContent } from "../testing/scenario";
import { executeTurn } from "./turn";

it("rejects the player's command when another actor is next in the queue", () => {
  const state = createState(testContent, "turn", asciiStart(["@.N"]));
  const player = state.location.entities[1];
  if (!player?.actor) {
    throw new Error("Missing test player.");
  }
  player.actor.nextActAt = 100;
  const current = nextActor(state.location.entities);
  if (!current) {
    throw new Error("Missing test actor.");
  }
  const spatial = new SpatialIndex(state.location);
  const before = structuredClone(state);

  expect(current.id).toBe(2);
  expect(
    executeTurn(state, testContent, spatial, current, {
      type: "move",
      actor: 1,
      direction: "east",
    }),
  ).toEqual({
    ok: false,
    reason: "command.notYourTurn",
  });
  expect(state).toEqual(before);
  expect(spatial.actorAt({ x: 0, y: 0 })).toBe(1);
  expect(spatial.actorAt({ x: 1, y: 0 })).toBeUndefined();
});
