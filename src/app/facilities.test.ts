import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { depotWorld } from "../content/world";
import { depot } from "../content/depot";
import { recordGame, parseReplay } from "../dev/replay";
import { CELL_FACES, step } from "../sim/core/geometry";
import { createGame } from "../sim/game";
import { buildStart } from "../sim/world/build-location";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { SAVE_VERSION } from "../sim/save/types";
import v28 from "../sim/save/examples/v28.json?raw";
import { generatedDungeons, generationThemes } from "../content/dungeons";
import { facilities } from "../content/facilities";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { cellIndex, cellPoint } from "../sim/core/grid";
import { createRngState, deriveSeed, Rng } from "../sim/core/rng";
import type { Game } from "../sim/game";
import { loadGame } from "../sim/game";
import { lightField } from "../sim/rules/light";
import { decodeSave, encodeSave } from "../sim/save/codec";
import type { ContentRegistry } from "../sim/templates";
import { facilityLift, planFacility } from "../sim/world/facility";
import { generateDungeon } from "../sim/world/generators/dungeon";
import { cardinalCells, reachableCells } from "../sim/world/generators/sections";
import { buildMinimap } from "../ui/minimap";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { renderGeneratorPreview } from "./generator-preview";
import { createDepotGame } from "./new-game";

const content: ContentRegistry = depotContent;
const text = createTranslator("ru", ruMessages, ruLexicon);
const actor = 1;
const makeGame = (seed: string) => createDepotGame(seed, { allowDevCommands: true });

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(JSON.stringify({ command, reason: result.reason }));
  }
  return result.events;
}

function goto(game: Game, location: string) {
  run(game, { type: "dev.goto", actor, location });
  run(game, { type: "dev.killGroup", actor, scope: "all" });
}

function generate(
  id: "location.research.1" | "location.research.4" | "location.ship",
  seed: string,
) {
  const definition = generatedDungeons.find((definition) => definition.id === id)!;
  const template = facilities.find(({ levels }) => levels.some((level) => level.id === id))!;
  const theme = generationThemes[definition.source.theme as keyof typeof generationThemes];
  const plan = planFacility(template, seed);
  const lift = facilityLift(template, plan, id);
  const layout = lift ? { ...definition, exits: [...definition.exits, lift] } : definition;
  const rng = new Rng(createRngState(deriveSeed(seed, "location", id, "0")));
  return {
    ...generateDungeon(layout, theme, rng, { template, plan, content }),
    definition: layout,
    template,
  };
}

it.each(["location.research.1", "location.ship"] as const)(
  "keeps the zones, furnishings and switches connected in %s on 300 seeds",
  (id) => {
    let relaxed = 0;
    let mandatory = 0;
    let armories = 0;
    let armed = 0;
    for (let seed = 0; seed < 300; seed += 1) {
      const { definition, template, graph, facility, tiles, doors, entities, locks } = generate(
        id,
        String(seed),
      );
      const plan = facility!;
      const grid = definition.source;
      const fail = (message: string) => {
        throw new Error(`${id}, seed ${seed}: ${message}`);
      };
      if (plan.rooms.length !== graph.sections.length) {
        fail("missing roles or sections");
      }
      const by = (cell: number) => plan.rooms[plan.byCell[cell]! - 1];
      const zoneTemplate = template.levels.find((level) => level.id === id)!.zones;
      if (by(cellIndex(definition.entry, grid.width))?.zone !== zoneTemplate[0]!.id) {
        fail("entry came after the first zone");
      }
      for (const zone of zoneTemplate) {
        mandatory += zone.mandatory?.length ?? 0;
        const rooms = plan.rooms.filter((room) => room.zone === zone.id);
        const visited = new Set([rooms[0]!.id]);
        for (const room of visited) {
          for (const { a, b } of graph.openings) {
            const next = a === room ? b : b === room ? a : undefined;
            if (next !== undefined && plan.rooms[next]?.zone === zone.id) {
              visited.add(next);
            }
          }
        }
        if (
          visited.size !== rooms.length ||
          (zone.mandatory ?? []).some((role) => !rooms.some((room) => room.role === role))
        ) {
          fail("disconnected zone or missing mandatory role");
        }
      }
      const objects = Object.values(entities);
      const blocked = new Set(
        objects
          .filter(({ terminal, object }) => terminal || object === "object.explosiveBarrel")
          .map(({ position }) => cellIndex(position!, grid.width)),
      );
      const passable = (cell: number) =>
        !blocked.has(cell) &&
        (doors[cell]
          ? !doors[cell].locked && !doors[cell].powered
          : content.tiles[tiles[cell]!]?.passable === true);
      const access = reachableCells(grid, definition.entry, passable);
      for (const device of objects.filter(({ controls }) => controls)) {
        if (!access.has(cellIndex(device.position!, grid.width))) {
          fail("a switch is behind a door that needs power");
        }
      }
      for (const { control } of locks) {
        if (
          !access.has(control) &&
          !cardinalCells(grid, control).some((next) => access.has(next))
        ) {
          fail("the keypad or lever clue is blocked");
        }
      }
      for (const room of plan.rooms) {
        relaxed += Number(!!room.relaxed?.length);
        const free = new Set(
          room.cells.filter(
            (cell) =>
              !blocked.has(cell) &&
              (!!doors[cell] || content.tiles[tiles[cell]!]?.passable === true),
          ),
        );
        const first = free.values().next().value;
        if (
          first !== undefined &&
          reachableCells(grid, cellPoint(first, grid.width), (cell) => free.has(cell)).size !==
            free.size &&
          graph.sections[room.id]?.kind === "room"
        ) {
          fail("furniture cut a room in two");
        }
        if (room.role === "armory") {
          armories += 1;
          armed += Number(
            objects.some(
              ({ position, item }) =>
                item?.templateId === "item.pistol" &&
                by(cellIndex(position!, grid.width))?.id === room.id,
            ),
          );
        }
      }
    }
    expect(relaxed / mandatory).toBeLessThan(0.04);
    if (id === "location.research.1") {
      expect(armories).toBeGreaterThanOrEqual(300);
      expect(armed / armories).toBeGreaterThan(0.7);
    }
  },
  30_000,
);

it("keeps the plan and floor layout independent of visit order and round-trips their state", () => {
  const first = makeGame("floor-order");
  const after = makeGame("floor-order");
  for (const floor of [1, 2]) {
    goto(after, `location.research.${floor}`);
  }
  for (const game of [first, after]) {
    goto(game, "location.research.3");
  }
  expect(first.state.core.world?.facilities).toEqual(after.state.core.world?.facilities);
  expect(first.state.location.tiles).toEqual(after.state.location.tiles);
  expect(first.state.location.facility).toEqual(after.state.location.facility);
  expect(first.state.location.power).toEqual(after.state.location.power);
  const decoded = decodeSave(encodeSave("facility", first.snapshot()), depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  expect(loadGame(decoded.value.snapshot, depotContent).snapshot()).toEqual(first.snapshot());
});

it("repowers only the chosen circuit and re-enables its terminal, lights and door", () => {
  const game = makeGame("powered-ship");
  goto(game, "location.ship");
  const { location } = game.state;
  const selection = Object.values(location.entities).find(
    ({ terminal, powered }) =>
      terminal &&
      powered &&
      Object.values(location.doors ?? {}).some((door) => door.powered?.circuit === powered.circuit),
  )!;
  const circuit = selection.powered!.circuit;
  const toggle = Object.values(location.entities).find(
    ({ controls }) => controls?.circuit === circuit,
  )!;
  const lamp = Object.keys(location.facility!.lamps)
    .map(Number)
    .find((cell) => location.facility?.lamps[cell]?.circuit === circuit)!;
  const door = Object.entries(location.doors!).find(
    ([, door]) => door.powered?.circuit === circuit,
  )!;
  const nearby = (position: { x: number; y: number }) => {
    const cell = cardinalCells(location, cellIndex(position, location.width)).find(
      (cell) => content.tiles[location.tiles[cell]!]?.passable,
    )!;
    run(game, { type: "dev.teleport", actor, to: cellPoint(cell, location.width) });
  };
  run(game, { type: "dev.power", actor, circuit, on: false });
  const before = { ...location.power };
  const dark = lightField(content, location, game.state.core.time).levels[lamp];
  nearby(selection.position!);
  expect(game.execute({ type: "interact", actor, target: selection.id })).toMatchObject({
    ok: false,
    reason: "command.noPower",
  });
  const doorPoint = cellPoint(Number(door[0]), location.width);
  nearby(doorPoint);
  expect(game.execute({ type: "openDoor", actor, target: doorPoint })).toMatchObject({
    ok: false,
    reason: "command.noPower",
  });
  nearby(toggle.position!);
  expect(run(game, { type: "interact", actor, target: toggle.id })).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "powerChanged", circuit, on: true }),
      expect.objectContaining({ type: "noiseEmitted", kind: "generator" }),
    ]),
  );
  expect(location.power).toEqual({ ...before, [circuit]: true });
  expect(lightField(content, location, game.state.core.time).levels[lamp]).toBeGreaterThan(dark!);
  nearby(selection.position!);
  run(game, { type: "interact", actor, target: selection.id });
  expect(game.state.core.interaction?.kind).toBe("terminal");
  run(game, { type: "endInteraction", actor });
  nearby(doorPoint);
  run(game, { type: "openDoor", actor, target: doorPoint });
});

it("activates the lift and previously sealed rooms from the bottom floor", () => {
  const game = makeGame("bottom-switch");
  goto(game, "location.research.1");
  const lift = Object.values(game.state.location.exits!).find(({ kind }) => kind === "lift")!;
  const [door] = Object.entries(game.state.location.doors!).find(
    ([, door]) => door.powered?.circuit === "main",
  )!;
  const toDoor = cellPoint(Number(door), game.state.location.width);
  const outsideDoor = cardinalCells(game.state.location, Number(door))
    .map((cell) => cellPoint(cell, game.state.location.width))
    .find(
      (point) =>
        depotContent.tiles[game.state.location.tiles[cellIndex(point, game.state.location.width)]!]
          ?.passable,
    )!;
  run(game, { type: "dev.teleport", actor, to: outsideDoor });
  expect(game.execute({ type: "openDoor", actor, target: toDoor })).toMatchObject({
    ok: false,
    reason: "command.noPower",
  });
  run(game, { type: "dev.teleport", actor, to: lift.position });
  expect(game.execute({ type: "travel", actor })).toMatchObject({
    ok: false,
    reason: "command.noPower",
  });
  goto(game, "location.research.4");
  const generator = Object.values(game.state.location.entities).find(
    ({ controls }) => controls?.circuit === "main",
  )!;
  run(game, { type: "dev.teleport", actor, to: generator.position! });
  run(game, { type: "interact", actor, target: generator.id });
  const back = Object.values(game.state.location.exits!).find(({ kind }) => kind === "lift")!;
  run(game, { type: "dev.teleport", actor, to: back.position });
  run(game, { type: "travel", actor });
  expect(game.state.location.id).toBe("location.research.1");
  expect(game.state.location.entities[actor]?.position).toEqual(lift.position);
  run(game, { type: "dev.teleport", actor, to: outsideDoor });
  run(game, { type: "openDoor", actor, target: toDoor });
});

it("reads only the selected schematic and inspects remembered terrain without issuing a turn", () => {
  const game = makeGame("facility-inspect");
  goto(game, "location.research.1");
  const { location } = game.state;
  const schema = Object.values(location.entities).find(({ schematic }) => schematic === "work")!;
  run(game, { type: "dev.teleport", actor, to: schema.position! });
  run(game, { type: "interact", actor, target: schema.id });
  expect(location.facility?.revealed).toEqual({ work: true });
  const map = buildMinimap(game.state, content, location.width, location.height);
  for (const room of location.facility!.rooms) {
    for (const cell of room.cells) {
      if (!location.explored[cell] && !location.exits?.[cell]) {
        expect(!!map.pixels[cell]).toBe(room.zone === "work");
      }
    }
  }
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  stack.handle({ type: "openMinimap" });
  expect(term.toText()).toMatchSnapshot("schematic minimap");
  stack.handle({ type: "cancel" });
  const before = game.snapshot();
  stack.handle({ type: "inspect" });
  expect(term.toText()).toContain("Схема этажа");
  expect(term.toText()).toMatchSnapshot("inspection");
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "cancel" });
  expect(game.snapshot()).toEqual(before);
});

it.each([
  ["lab", "alpha", 1],
  ["lab", "beta", 4],
  ["ship", "gamma", 1],
] as const)("prints an overlay of %s %s floor %i", (kind, seed, depth) => {
  const preview = renderGeneratorPreview(kind, seed, depth, true);
  expect(preview).toMatchSnapshot();
});

it("speaks each room remark just once and replays the power change without recording inspection", () => {
  const recording = recordGame(makeGame("facility-replay"));
  const { game } = recording;
  goto(game, "location.research.4");
  const { location } = game.state;
  const room = location.facility!.rooms.find(({ role, remark }) => role === "generator" && remark)!;
  const position = room.cells
    .map((cell) => cellPoint(cell, location.width))
    .find((point) => {
      const entrance = cellIndex(point, location.width);
      return (
        content.tiles[location.tiles[entrance]!]?.passable &&
        !Object.values(location.entities).some(
          ({ terminal, position }) => terminal && position?.x === point.x && position.y === point.y,
        ) &&
        CELL_FACES.some((direction) => {
          const next = step(point, direction);
          return (
            room.cells.includes(cellIndex(next, location.width)) &&
            content.tiles[location.tiles[cellIndex(next, location.width)]!]?.passable
          );
        })
      );
    })!;
  const direction = CELL_FACES.find((direction) => {
    const next = step(position, direction);
    const cell = cellIndex(next, location.width);
    return (
      room.cells.includes(cell) &&
      content.tiles[location.tiles[cell]!]?.passable &&
      !Object.values(location.entities).some(
        ({ terminal, position }) => terminal && position?.x === next.x && position.y === next.y,
      )
    );
  })!;
  for (let retry = 0; retry < 2; retry += 1) {
    run(game, { type: "dev.teleport", actor, to: position });
    run(game, { type: "move", actor, direction });
  }
  expect(game.state.core.log.filter(({ key }) => key === room.remark)).toHaveLength(1);
  run(game, { type: "dev.power", actor, circuit: "main", on: true });
  const raw = JSON.stringify(recording.replay());
  const stack = new ScreenStack(new MemoryTerminal(80, 25), (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  stack.handle({ type: "inspect" });
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "cancel" });
  expect(JSON.stringify(recording.replay())).toBe(raw);
  expect(replayScenario(makeGame, parseReplay(raw)!).hash).toBe(stateHash(game.state));
});

it("leaves a previously generated level intact while filling a floor first visited in v28", () => {
  const old = createGame({
    content: { ...content, facilities: undefined },
    seed: "before-furnishings",
    start: buildStart(depot),
    world: depotWorld,
    allowDevCommands: true,
  });
  goto(old, "location.research.1");
  const prior = old.snapshot().locations.find(({ id }) => id === "location.research.1")!;
  const previous = encodeSave("legacy floor", old.snapshot()).replace(
    `"saveVersion":${SAVE_VERSION}`,
    '"saveVersion":27',
  );
  const decoded = decodeSave(previous, content);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, content, { allowDevCommands: true });
  goto(game, "location.research.4");
  expect(game.state.location.facility?.id).toBe("research");
  expect(game.state.core.world?.facilities?.["research"]?.legacy).toContain("location.research.1");
  expect(Object.values(game.state.location.exits ?? {}).some(({ kind }) => kind === "lift")).toBe(
    false,
  );
  const original = game.snapshot().locations.find(({ id }) => id === prior.id)!;
  expect(original.tiles).toEqual(prior.tiles);
  expect(original.facility).toBeUndefined();
});

it("loads a v28 portable fixture with role and power metadata", () => {
  const decoded = decodeSave(v28, content);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const { snapshot } = decoded.value;
  const ship = snapshot.locations.find(({ id }) => id === "location.ship")!;
  expect(ship.facility?.rooms.some(({ role }) => role === "generator")).toBe(true);
  expect(Object.values(ship.power ?? {})).toContain(false);
  expect(snapshot.core.world?.facilities?.["ship"]?.mainOn).toBe(false);
  expect(decodeSave(v28.replace(/"mainOn":\s*false/u, '"mainOn":"off"'), content).ok).toBe(false);
});

it("generates the largest furnished floor within the time budget", () => {
  generate("location.research.4", "warm");
  const times = Array.from({ length: 9 }, (_, index) => {
    const start = performance.now();
    generate("location.research.4", String(index));
    return performance.now() - start;
  });
  expect(times.sort((a, b) => a - b)[4]).toBeLessThan(120);
});
