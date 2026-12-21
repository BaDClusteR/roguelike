import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Direction } from "../sim/core/geometry";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { leverDoorChanges } from "../sim/rules/levers";
import { doorAt } from "../sim/rules/terrain";
import { asciiStart } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { buildMinimap } from "../ui/minimap";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);
const tile = (id: string) => content.tiles.findIndex((entry) => entry.id === id);
const door = { x: 10, y: 2 };
const cell = door.y * 12 + door.x;

/** The lever hangs on the upper wall; the door it works is around the corner. */
function rooms(object: "object.facilityLever" | "object.facilitySchematic", seed: string) {
  const start = asciiStart(
    [
      "############",
      "#@....#....#",
      "#.....#...+#",
      "#.....#....#",
      "#..........#",
      "############",
    ],
    {
      "@": { tile: 0, creature: "creature.courier", player: true },
      ".": { tile: 0 },
      "#": { tile: 1 },
      "+": { tile: tile("tile.closedDoor") },
    },
  );
  const { location } = start;
  location.doors = {
    [cell]: {
      openTile: tile("tile.openDoor"),
      closedTile: tile("tile.closedDoor"),
      open: false,
      locked: true,
      tag: "facility.maintenance",
    },
  };
  location.entities[50] = {
    id: 50,
    object,
    position: { x: 1, y: 1 },
    ...(object === "object.facilitySchematic" && { schematic: "work" }),
  };
  location.rememberedTiles = location.tiles.slice();
  location.explored.fill(1);
  return createGame({ content, start, seed });
}

function open(game: Game) {
  const term = new MemoryTerminal(100, 40);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  const at = (point: { x: number; y: number }) => {
    const rows = term.toText().split("\n");
    const y = rows.findIndex((row) => row.includes("@"));
    const hero = game.state.location.entities[actor]!.position!;
    return term.cellAt(rows[y]!.indexOf("@") + point.x - hero.x, y + point.y - hero.y);
  };
  const go = (direction: Direction) => stack.handle({ type: "move", direction });
  return { term, at, go };
}

it("pulls a lever on the wall with a step, both ways, and marks its door on the map", () => {
  const game = rooms("object.facilityLever", "lever");
  game.execute({ type: "move", actor, direction: "east" });
  game.execute({ type: "move", actor, direction: "west" });
  const { at, go } = open(game);
  const hung = at({ x: 1, y: 0 });
  expect(hung).toMatchObject({ ch: "╤", fg: "psi" });
  expect(at(door)).toMatchObject({ fg: "memory" });

  go("north");
  expect(doorAt(game.state.location, door)).toMatchObject({ open: true });
  expect(game.state.location.entities[actor]?.position).toEqual({ x: 1, y: 1 });
  expect([...leverDoorChanges(content, game.state.location)]).toEqual([[cell, true]]);
  expect(at(door)).toMatchObject({ ch: "+", fg: "ok" });

  // Back again before the hero has seen it: nothing has changed for them.
  go("north");
  expect(doorAt(game.state.location, door)).toMatchObject({ open: false, locked: true });
  expect(at(door)).toMatchObject({ fg: "memory" });

  // The hero remembers the door open, and the lever shuts it.
  const snapshot = game.snapshot();
  const place = snapshot.locations[0]!;
  place.doors![cell] = { ...place.doors![cell]!, open: true };
  delete place.doors![cell]!.locked;
  place.tiles[cell] = place.rememberedTiles![cell] = tile("tile.openDoor");
  const opened = loadGame(snapshot, content);
  const screen = open(opened);
  screen.go("north");
  expect(doorAt(opened.state.location, door)).toMatchObject({ open: false, locked: true });
  expect(screen.at(door)).toMatchObject({ fg: "warn" });
  expect(JSON.stringify(buildMinimap(opened.state, content, 80, 40))).toContain("ui.lever.closed");
});

it("does not shut a door on somebody who stands in it", () => {
  const game = rooms("object.facilityLever", "doorway");
  const pull = { type: "interact", actor, target: 50 } as const;
  expect(game.execute(pull).ok).toBe(true);
  const snapshot = game.snapshot();
  snapshot.locations[0]!.entities[60] = {
    id: 60,
    templateId: "creature.trader",
    position: { ...door },
    actor: { nextActAt: snapshot.core.time + 100_000 },
    health: { hp: 10 },
  };
  snapshot.core.nextId = Math.max(snapshot.core.nextId, 61);
  const blocked = loadGame(snapshot, content);
  expect(blocked.execute(pull).ok).toBe(true);
  expect(doorAt(blocked.state.location, door)).toMatchObject({ open: true });
  expect(blocked.state.core.log.at(-1)?.key).toBe("ui.terminal.doorBlocked");
});

it("reads a floor plan with a step into the wall it hangs on, once", () => {
  const game = rooms("object.facilitySchematic", "plan");
  const snapshot = game.snapshot();
  snapshot.locations[0]!.facility = {
    id: "research",
    rooms: [],
    byCell: new Uint16Array(72),
    signs: {},
    lamps: {},
    revealed: {},
    spoken: {},
  };
  const mapped = loadGame(snapshot, content);
  const { go } = open(mapped);
  go("north");
  expect(mapped.state.location.facility?.revealed).toEqual({ work: true });
  const { time } = mapped.state.core;
  go("north");
  expect(mapped.state.core.time).toBe(time);
});
