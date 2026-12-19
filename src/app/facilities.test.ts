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
import v31 from "../sim/save/examples/v31.json?raw";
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
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { cardinalCells, reachableCells } from "../sim/world/generators/sections";
import { buildMinimap } from "../ui/minimap";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { opposite, wallBehind } from "../ui/wall-mounts";
import { renderGeneratorPreview } from "./generator-preview";
import { createDepotGame } from "./new-game";

const content: ContentRegistry = depotContent;
const text = createTranslator("ru", ruMessages, ruLexicon);
const actor = 1;
const makeGame = (seed: string) => createDepotGame(seed, { allowDevCommands: true });

it("fits utility rooms and furnishings to the new laboratory layout", { tags: "slow" }, () => {
  let alcoves = 0;
  for (const seed of ["alpha", "beta", "gamma", "delta", "fixture-0", "fixture-1"]) {
    const preview = prepareDungeonPreviews(content, generatedDungeons, "lab", seed);
    for (const depth of preview.depths) {
      const floor = preview.floor(depth)!;
      const grid = floor.definition.source;
      const map = floor.facility!;
      const roomAt = (cell: number) => map.rooms[map.byCell[cell]! - 1]!;
      const lockerRooms = ["lockerRoom", "serviceLockerRoom"];
      const wall = (cell: number) =>
        cardinalCells(grid, cell).some(
          (next) => !floor.doors[next] && floor.tiles[next] === grid.wall,
        );
      const objects = Object.values(floor.entities);
      expect(objects.some(({ object }) => object === "object.bed")).toBe(false);
      const bathrooms = map.rooms.filter(({ role }) =>
        ["washroomMen", "washroomWomen", "washroomStall"].includes(role),
      );
      expect(bathrooms.map(({ role }) => role).sort()).toEqual(
        ["washroomMen", "washroomWomen", ...Array<string>(6).fill("washroomStall")].sort(),
      );
      for (const room of bathrooms) {
        if (room.role === "washroomStall") {
          expect(room.cells.filter((cell) => !floor.doors[cell])).toHaveLength(1);
          expect(room.doors).toHaveLength(1);
        }
        for (const door of room.doors) {
          expect(floor.doors[door]).toBeDefined();
          expect(floor.doors[door]?.locked).toBeUndefined();
          expect(floor.doors[door]?.codeLock).toBeUndefined();
          expect(floor.doors[door]?.powered).toBeUndefined();
        }
      }
      expect(objects.filter(({ object }) => object === "object.facilityToilet")).toHaveLength(6);
      for (const { role, cells } of map.rooms) {
        if (role === "switchboard") {
          const interior = cells
            .filter((cell) => !floor.doors[cell])
            .map((cell) => cellPoint(cell, grid.width));
          const width = new Set(interior.map(({ x }) => x)).size;
          const height = new Set(interior.map(({ y }) => y)).size;
          expect([width, height].sort()).toEqual([3, 5]);
        }
      }
      let cargo = 0;
      let stored = 0;
      for (const { position, terminal, schematic, object, controls } of objects) {
        const cell = cellIndex(position!, grid.width);
        if (
          terminal ||
          (object === "object.staffLocker" && !lockerRooms.includes(roomAt(cell).role))
        ) {
          expect(wall(cell)).toBe(true);
        }
        if (
          terminal &&
          terminal !== "terminal.incidentJournal" &&
          terminal !== "terminal.surveillance"
        ) {
          const station = content.traces?.incident?.workstations?.find(
            (entry) => entry.terminal === terminal,
          );
          expect(station?.roles ?? ["office", "laboratory", "server", "guard"]).toContain(
            roomAt(cell).role,
          );
        }
        if (schematic) {
          expect(floor.graph.sections[roomAt(cell).id]!.kind).not.toBe("room");
        }
        if (object === "object.facilityCrate" || object === "object.explosiveBarrel") {
          cargo += 1;
          stored += Number(roomAt(cell).role === "storage");
        }
        if (
          controls &&
          floor.graph.sections[roomAt(cell).id]!.kind === "corridor" &&
          cardinalCells(grid, cell).filter((next) => content.tiles[floor.tiles[next]!]?.passable)
            .length === 1
        ) {
          alcoves += 1;
        }
      }
      expect(cargo).toBeLessThanOrEqual(20);
      expect(stored).toBeGreaterThan(cargo * 0.7);
      const lockers = [...floor.tiles.keys()].filter((cell) => floor.tiles[cell] === 21);
      const blocked = new Set(
        objects.flatMap(({ position, object, terminal }) =>
          position &&
          (terminal || (object && content.objects?.[object]?.pushStrength !== undefined))
            ? [cellIndex(position, grid.width)]
            : [],
        ),
      );
      for (const cell of [...lockers, ...blocked]) {
        expect(
          cardinalCells(grid, cell).some(
            (next) =>
              !blocked.has(next) &&
              (floor.doors[next] || content.tiles[floor.tiles[next]!]?.passable),
          ),
          `blocked interaction at ${JSON.stringify(cellPoint(cell, grid.width))} on ${seed}, floor ${depth}`,
        ).toBe(true);
      }
      expect(lockers.every((cell) => lockerRooms.includes(roomAt(cell).role) || wall(cell))).toBe(
        true,
      );
      if (floor.zones.some(({ id }) => id === "living")) {
        const researchLockers = lockers.filter((cell) => roomAt(cell).role === "lockerRoom");
        expect(
          researchLockers.filter((cell) => roomAt(cell).zone === "living").length,
        ).toBeGreaterThan(researchLockers.length / 2);
      }
    }
  }
  expect(alcoves).toBeGreaterThan(0);
});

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
  const lift = facilityLift(template, plan, definition, content);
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
  { tags: "slow", timeout: 180_000 },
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
      const shift =
        grid.kind === "facility"
          ? content.generationThemes?.[grid.theme]?.laboratoryAmenities
          : undefined;
      if (by(cellIndex(definition.entry, grid.width))?.zone !== zoneTemplate[0]!.id) {
        fail("entry came after the first zone");
      }
      const post = graph.sections.find(({ role }) => role === "guard");
      if (post && plan.rooms[post.id]?.role !== "guard") {
        fail("the entry prefab lost its guard role");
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
          (zone.mandatory ?? []).some(
            (role) =>
              !rooms.some(
                (room) => room.role === (shift && role === "cabin" ? shift.staffRoom : role),
              ),
          )
        ) {
          fail("disconnected zone or missing mandatory role");
        }
      }
      const objects = Object.values(entities);
      const blocked = new Set(
        objects
          .filter(
            ({ terminal, object }) =>
              terminal || (object && content.objects?.[object]?.pushStrength !== undefined),
          )
          .map(({ position }) => cellIndex(position!, grid.width)),
      );
      const passable = (cell: number) =>
        !blocked.has(cell) &&
        (doors[cell]
          ? !doors[cell].locked && !doors[cell].powered
          : content.tiles[tiles[cell]!]?.passable === true);
      const access = reachableCells(grid, definition.entry, passable);
      for (const device of objects.filter(({ controls }) => controls)) {
        const cell = cellIndex(device.position!, grid.width);
        if (!device.controls?.circuit.startsWith("light.room.") && !access.has(cell)) {
          fail("a switch is behind a door that needs power");
        }
        if (!cardinalCells(grid, cell).some((next) => !doors[next] && tiles[next] === grid.wall)) {
          fail("a switch is away from a wall");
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
);

it("sizes laboratory locker rooms to the staff assigned to each floor", () => {
  const preview = prepareDungeonPreviews(content, generatedDungeons, "lab", "gamma");
  for (const depth of preview.depths) {
    const { plan, definition, facility, entities, tiles, theme } = preview.floor(depth)!;
    const staff = plan!.traces!.staff.filter(({ cabin }) => cabin.level === definition.id);
    const { locker, lockerTile } = theme.laboratoryAmenities!;
    const rooms = facility!.rooms.filter(
      ({ role }) => role === "lockerRoom" || role === "serviceLockerRoom",
    );
    for (const room of rooms) {
      const assigned = staff.filter(({ cabin }) => cabin.room === room.id).length;
      expect(assigned).toBeGreaterThan(0);
      expect(room.cells.filter((cell) => tiles[cell] === lockerTile).length).toBeLessThanOrEqual(
        assigned + 1,
      );
    }
    const homes = new Set(staff.map(({ cabin }) => cabin.room));
    const owners = Object.values(entities).flatMap(({ object, staff, position }) => {
      if (object !== locker) {
        return [];
      }
      expect(staff).toBeDefined();
      const cell = cellIndex(position!, definition.source.width);
      const room = facility!.byCell[cell]! - 1;
      // Somebody may keep one more locker at work.
      if (!homes.has(room)) {
        return [];
      }
      expect(tiles[cell]).toBe(lockerTile);
      return [{ id: staff!.id, room }];
    });
    expect(owners).toHaveLength(staff.length);
    for (const { id, cabin } of staff) {
      expect(owners).toContainEqual({ id, room: cabin.room });
    }
    const slots = tiles.filter((tile) => tile === lockerTile);
    expect(slots.length - staff.length).toBeLessThanOrEqual(Math.ceil(staff.length / 10));
  }
});

it("draws a locker that never opens in grey and a personal one in brown", () => {
  const game = makeGame("alpha");
  expect(game.execute({ type: "dev.goto", actor, location: "location.research.1" }).ok).toBe(true);
  const { location } = game.state;
  const lockers = (object: string) =>
    Object.values(location.entities).flatMap((entity) =>
      entity.object === object && entity.position ? [entity.position] : [],
    );
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;
  const spots = Array.from(location.facility!.byCell).flatMap((room, cell) => {
    const point = cellPoint(cell, location.width);
    const personal = lockers("object.staffLocker").find((other) => near(point, other));
    const unused = lockers("object.unusedLocker").find((other) => near(point, other));
    return room && personal && unused && game.actorAt(point) === undefined
      ? [{ point, personal, unused }]
      : [];
  });
  const spot = spots.find(
    ({ point }) => game.execute({ type: "dev.teleport", actor, to: point }).ok,
  )!;
  const term = new MemoryTerminal(110, 40);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("@"));
  const x = rows[y]!.indexOf("@");
  const cellOf = ({ x: column, y: row }: { x: number; y: number }) =>
    term.cellAt(x + column - spot.point.x, y + row - spot.point.y);
  expect(cellOf(spot.personal)).toMatchObject({ ch: "▥", fg: "metal" });
  expect(cellOf(spot.unused)).toMatchObject({ ch: "▥", fg: "lockedMetal" });
});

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
    reason: "command.noMainPower",
  });
  run(game, { type: "dev.teleport", actor, to: lift.position });
  expect(game.execute({ type: "travel", actor })).toMatchObject({
    ok: false,
    reason: "command.noMainPower",
  });
  goto(game, "location.research.4");
  const generator = Object.values(game.state.location.entities).find(
    ({ controls }) => controls?.circuit === "main",
  )!;
  run(game, { type: "dev.teleport", actor, to: generator.position! });
  run(game, { type: "interact", actor, target: generator.id });
  expect(game.state.core.log.some(({ key }) => key === "log.mainPowerOn")).toBe(true);
  run(game, { type: "interact", actor, target: generator.id });
  expect(game.state.core.log.some(({ key }) => key === "log.mainPowerOff")).toBe(true);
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
  goto(game, "location.research.2");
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
  if (kind === "ship") {
    expect(preview).toMatchSnapshot();
    return;
  }
  const [width, height] = depth === 1 ? [119, 104] : [113, 109];
  const [header, ...lines] = preview.split("\n");
  expect(header).toContain(`${width}x${height}`);
  expect(lines.slice(0, height).every((line) => line.length === width)).toBe(true);
  expect(lines.slice(height)).toContainEqual(expect.stringMatching(/^#[0-9]+ .+ · score/u));
  expect(lines.slice(height)).toContainEqual(expect.stringMatching(/^pattern /u));
  expect(
    [header, ...lines.slice(0, 18).map((line) => line.slice(0, 60))].join("\n"),
  ).toMatchSnapshot();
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

it("preserves an unseen terminal's last observed power state in a portable save", () => {
  const decoded = decodeSave(v31, content);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, content, { allowDevCommands: true });
  const point = { x: 5, y: 1 };
  const cell = cellIndex(point, game.state.location.width);
  expect(game.isVisible(point)).toBe(false);
  expect(game.state.location.rememberedPower?.[cell]?.on).toBe(false);
  expect(buildMinimap(game.state, content, 7, 3).pixels[cell]).toMatchObject({
    color: "ok",
    circuit: "deck",
    powerChange: true,
  });
  const saved = game.snapshot();
  expect(saved.locations).toEqual(decoded.value.snapshot.locations);
  expect(decodeSave(encodeSave(decoded.value.name, saved), content)).toEqual({
    ok: true,
    value: { name: decoded.value.name, snapshot: saved },
  });
  expect(decodeSave(v31.replace('"on": false', '"on": "unknown"'), content).ok).toBe(false);
  expect(decodeSave(v31.replace('"12":', '"21":'), content).ok).toBe(false);
  run(game, { type: "dev.teleport", actor, to: { x: 4, y: 1 } });
  expect(game.state.location.rememberedPower?.[cell]?.on).toBe(true);
  expect(buildMinimap(game.state, content, 7, 3).pixels[cell]?.powerChange).toBeUndefined();
});

it("generates the largest furnished floor within the time budget", { tags: "slow" }, () => {
  generate("location.research.4", "warm");
  const times = Array.from({ length: 9 }, (_, index) => {
    const start = performance.now();
    generate("location.research.4", String(index));
    return performance.now() - start;
  });
  expect(times.sort((a, b) => a - b)[4]).toBeLessThan(120);
});

it("flips a breaker or a light switch when the hero steps into the wall it hangs on", () => {
  const game = makeGame("wall-switch");
  goto(game, "location.research.4");
  const { location } = game.state;
  const switches = Object.values(location.entities).filter(
    (entity) =>
      entity.controls && entity.position && wallBehind(content, location, entity.position),
  );
  expect(switches.length).toBeGreaterThan(0);
  const term = new MemoryTerminal(100, 40);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  for (const fixture of switches) {
    const mount = wallBehind(content, location, fixture.position!)!;
    run(game, { type: "dev.teleport", actor, to: fixture.position! });
    stack.requestRender();
    const before = game.state.core.log.length;
    const time = game.state.core.time;
    stack.handle({ type: "move", direction: opposite[mount.side] });
    expect(game.state.location.entities[actor]?.position).toEqual(fixture.position);
    expect(game.state.core.time).toBeGreaterThan(time);
    expect(game.state.core.log.length).toBeGreaterThan(before);
  }
});

it("shows a thing on a wall only from the side it hangs on, remembered or not", () => {
  const game = makeGame("wall-switch");
  goto(game, "location.research.4");
  const { location } = game.state;
  const term = new MemoryTerminal(100, 40);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  const glyphAt = (point: { x: number; y: number }) => {
    const rows = term.toText().split("\n");
    const y = rows.findIndex((row) => row.includes("@"));
    const hero = game.state.location.entities[actor]!.position!;
    return term.cellAt(rows[y]!.indexOf("@") + point.x - hero.x, y + point.y - hero.y)?.ch;
  };
  let checked = 0;
  for (const fixture of Object.values(location.entities)) {
    const mount =
      fixture.controls && fixture.position && wallBehind(content, location, fixture.position);
    if (!mount) {
      continue;
    }
    const behind = step(mount.point, opposite[mount.side]);
    if (!game.execute({ type: "dev.teleport", actor, to: fixture.position! }).ok) {
      continue;
    }
    stack.requestRender();
    const front = glyphAt(mount.point);
    if (!game.execute({ type: "dev.teleport", actor, to: behind }).ok) {
      continue;
    }
    stack.requestRender();
    // From behind the wall the ledge is gone, though the hero has just seen it.
    expect(glyphAt(mount.point)).not.toBe(front);
    checked += 1;
  }
  expect(checked).toBeGreaterThan(0);
});

it("keeps lockers and safes inside rooms, out of the corridors", { tags: "slow" }, () => {
  const misplaced: string[] = [];
  for (const kind of ["lab", "ship"] as const) {
    for (const seed of ["alpha", "beta", "gamma", "e5"]) {
      const preview = prepareDungeonPreviews(content, generatedDungeons, kind, seed);
      for (const depth of preview.depths) {
        const floor = preview.floor(depth)!;
        const map = floor.facility!;
        const { width } = floor.definition.source;
        for (const { object, position } of Object.values(floor.entities)) {
          if (!position || (object !== "object.staffLocker" && object !== "object.staffSafe")) {
            continue;
          }
          const room = map.rooms[map.byCell[position.y * width + position.x]! - 1];
          if (!room || floor.graph.sections[room.id]?.kind !== "room") {
            misplaced.push(`${kind} ${seed} ${depth}: ${object} at ${position.x},${position.y}`);
          }
        }
      }
    }
  }
  expect(misplaced).toEqual([]);
});
