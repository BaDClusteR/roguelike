import { asciiStart } from "../sim/testing/scenario";
import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createGame, loadGame } from "../sim/game";
import { itemsOnFloor } from "../sim/rules/items";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v37.json?raw";

it("round-trips a pair of floor stacks and closes the pile when one stack remains", () => {
  const decoded = decodeSave(fixture, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, depotContent);
  expect(decodeSave(encodeSave(decoded.value.name, game.snapshot()), depotContent)).toEqual(
    decoded,
  );
  const point = { x: 1, y: 0 };
  expect(itemsOnFloor(game.state.location, point)).toHaveLength(2);
  expect(
    game.execute({
      type: "transferItems",
      actor: 1,
      target: 3,
      buy: [{ item: 3, count: 2 }],
      sell: [],
    }),
  ).toMatchObject({ ok: true });
  expect(itemsOnFloor(game.state.location, point)).toMatchObject([{ id: 2 }]);
  expect(game.state.core.interaction).toBeUndefined();
  expect(game.state.location.entities[1]?.inventory?.items).toMatchObject([
    { id: 3, templateId: "item.bandage", count: 2 },
  ]);
});

it("maps only unseen architectural features when an area schematic is read", () => {
  const start = asciiStart(["@.............................", ".............................."], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
  });
  const { location } = start;
  const byCell = new Uint16Array(location.tiles.length);
  const mappedFloor = 24;
  const knownFloor = 25;
  const wall = location.width + mappedFloor;
  const exit = 23;
  byCell[exit] = byCell[mappedFloor] = byCell[knownFloor] = 1;
  location.tiles[wall] = 1;
  location.explored[knownFloor] = 1;
  location.rememberedTiles = new Uint16Array(location.tiles.length);
  location.facility = {
    id: "research",
    rooms: [
      {
        id: 0,
        zone: "work",
        role: "office",
        cells: [exit, mappedFloor, knownFloor],
        doors: [],
        score: 0,
      },
    ],
    byCell,
    signs: {},
    lamps: {},
    revealed: {},
    spoken: {},
  };
  location.entities[2] = {
    id: 2,
    object: "object.facilitySchematic",
    schematic: "work",
    position: { x: 0, y: 0 },
  };
  const game = createGame({ start, content: depotContent, seed: "survey-outline" });
  expect(game.execute({ type: "interact", actor: 1, target: 2 }).ok).toBe(true);
  expect(game.state.location.explored[wall]).toBe(1);
  expect(game.state.location.rememberedTiles?.[wall]).toBe(1);
  expect(game.state.location.explored[mappedFloor]).toBe(0);
  expect(game.state.location.explored[knownFloor]).toBe(1);
  expect(game.state.location.rememberedTiles?.[knownFloor]).toBe(0);
});
