import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { roomRoles } from "../content/rooms";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { chargeAt } from "../sim/commands/discharge";
import { cellIndex, cellPoint } from "../sim/core/grid";
import { createGame, loadGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { cardinalCells, reachableCells } from "../sim/world/generators/sections";
import { MemoryTerminal } from "../ui/memory-terminal";
import { drawLookCard, lookCardHeights } from "../ui/screens/look-card";
import { lookAt } from "../ui/screens/look-subject";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);
const tileId = (id: string) => depotContent.tiles.findIndex((tile) => tile.id === id);
const dead = tileId("tile.serverRack");
const running = tileId("tile.serverRackRunning");
const wreck = tileId("tile.serverWreck");
const rack = { x: 4, y: 1 };
const shot = { type: "fire", actor, target: rack } as const;

function room(seed = "racks", loaded = 6) {
  const start = asciiStart([".......", "@...Rs.", ".....s.", "......s", "D......"], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
    s: { tile: 0, creature: "creature.labTechnician" },
    R: { tile: running },
    D: { tile: dead },
  });
  const hero = start.location.entities[actor]!;
  hero.inventory = { items: [{ id: 20, templateId: "item.pistol", count: 1, loaded }] };
  hero.equipment = { hand: 20 };
  return createGame({ content: depotContent, start, seed, allowDevCommands: true });
}

const load = (raw: string) => {
  const saved = decodeSave(raw, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  return loadGame(saved.value.snapshot, depotContent);
};

it("keeps the tile numbers that the rooms use", () => {
  const rule = roomRoles.server!.furniture!.find(({ at }) => at === "rows");
  expect(rule).toMatchObject({ tile: dead, variant: { tile: running } });
});

it("stops a bullet, breaks on it and stuns only those who stand next to it", () => {
  const recording = recordGame(room());
  const { game } = recording;
  const copy = load(encodeSave("racks", game.snapshot()));
  const events = [];
  while (game.state.location.tiles[cellIndex(rack, 7)] === running) {
    const result = game.execute(shot);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    expect(copy.execute(shot).ok).toBe(true);
    events.push(...result.events);
  }
  expect(game.state.location.tiles[cellIndex(rack, 7)]).toBe(wreck);
  expect(events).toContainEqual(
    expect.objectContaining({ type: "fixtureStruck", position: rack, broken: true }),
  );
  const flash = events.find(({ type }) => type === "electricDischarge");
  expect(flash).toMatchObject({ actor, position: rack });
  const stunned = events.flatMap((event) =>
    event.type === "effectApplied" && event.effectId === "effect.stun" ? [event.subject.id] : [],
  );
  expect(stunned).toEqual([2, 3]);
  expect(stateHash(copy.state)).toBe(stateHash(game.state));
  const replay = parseReplay(JSON.stringify(recording.replay()))!;
  expect(replayScenario(room, replay).hash).toBe(stateHash(game.state));
});

it("strikes the one who broke it from the next cell", () => {
  const game = room();
  expect(game.execute({ type: "dev.teleport", actor, to: { x: 3, y: 1 } }).ok).toBe(true);
  while (game.state.location.tiles[cellIndex(rack, 7)] === running) {
    expect(game.execute(shot).ok).toBe(true);
  }
  expect(game.state.location.entities[actor]!.effects).toContainEqual(
    expect.objectContaining({ effectId: "effect.stun" }),
  );
});

it("breaks a silent rack without a discharge", () => {
  const game = room();
  const target = { x: 0, y: 4 };
  const events = [];
  while (game.state.location.tiles[cellIndex(target, 7)] === dead) {
    const result = game.execute({ type: "fire", actor, target });
    events.push(...(result.ok ? result.events : []));
  }
  expect(events.map(({ type }) => type)).toContain("fixtureStruck");
  expect(events.map(({ type }) => type)).not.toContain("electricDischarge");
});

it(
  "furnishes every server room of the laboratory and leaves each passage open",
  { tags: "slow" },
  () => {
    let rooms = 0;
    let live = 0;
    for (const seed of ["alpha", "beta", "gamma"]) {
      const preview = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", seed);
      for (const depth of preview.depths) {
        const { tiles, facility, definition, doors } = preview.floor(depth)!;
        const grid = definition.source;
        for (const { role, cells, zone } of facility!.rooms) {
          const racks = cells.filter((cell) => [dead, running].includes(tiles[cell]!));
          if (role !== "server") {
            expect(racks).toEqual([]);
            continue;
          }
          rooms += 1;
          expect(racks.length).toBeGreaterThan(0);
          const free = new Set(
            cells.filter((cell) => doors[cell] || depotContent.tiles[tiles[cell]!]!.passable),
          );
          const [first] = free;
          expect(
            reachableCells(grid, cellPoint(first!, grid.width), (cell) => free.has(cell)).size,
          ).toBe(free.size);
          for (const cell of racks) {
            expect(cardinalCells(grid, cell).some((next) => free.has(next))).toBe(true);
            if (tiles[cell] === running) {
              live += 1;
              expect(facility!.lamps[cell]?.circuit).toBe(zone);
            }
          }
        }
      }
    }
    expect(rooms).toBeGreaterThan(10);
    expect(live).toBeGreaterThan(rooms);
  },
);

it("falls silent when the circuit of the room is off", () => {
  const game = room();
  const location = structuredClone(game.state.location) as Parameters<
    typeof chargeAt
  >[0]["location"];
  const state = { core: game.state.core, location } as Parameters<typeof chargeAt>[0];
  expect(chargeAt(state, depotContent, rack)).toBe("effect.stun");
  location.power = { work: false };
  location.facility = {
    id: "facility.test",
    rooms: [],
    byCell: new Uint16Array(35),
    signs: {},
    lamps: { [cellIndex(rack, 7)]: { circuit: "work" } },
    revealed: {},
    spoken: {},
  };
  expect(chargeAt(state, depotContent, rack)).toBeUndefined();
  location.power.work = true;
  expect(chargeAt(state, depotContent, rack)).toBe("effect.stun");
});

it("names a running rack in the card and tells about the discharge", () => {
  const game = room();
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  expect(term.toText()).toContain("▤");
  const card = (point: typeof rack) => {
    const look = lookAt(
      { game, content: depotContent, text, isThreat: () => false, inspecting: true },
      point,
    )!.card;
    const out = new MemoryTerminal(38, lookCardHeights(look)[0]!);
    drawLookCard(out, 0, 0, look);
    out.flush();
    return out.toText();
  };
  expect(card(rack)).toContain("СЕРВЕР");
  expect(card(rack)).toContain("включён");
  expect(card({ x: 0, y: 4 })).not.toContain("СЕРВЕР ");
  while (game.state.location.tiles[cellIndex(rack, 7)] === running) {
    expect(game.execute(shot).ok).toBe(true);
  }
  expect(card(rack)).toContain("Обломки стойки");
  expect(game.state.core.log.map(({ key }) => key)).toContain("log.electricDischarge");
});
