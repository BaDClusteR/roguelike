import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { cellIndex } from "../sim/core/grid";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import surveillanceSave from "../sim/save/examples/v33.json?raw";
import rememberedSurveillanceSave from "../sim/save/examples/v34.json?raw";
import { cameraFeeds, surveillanceVision } from "../sim/terminal/surveillance";
import { asciiStart } from "../sim/testing/scenario";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { reachableCells } from "../sim/world/generators/sections";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const text = createTranslator("ru", ruMessages, ruLexicon);
const player = { type: "cameraTurn", actor: 1, camera: 4 } as const;
const cameraPosition = { x: 15, y: 3 };

function fixture() {
  const start = asciiStart(
    [
      "........................",
      "........................",
      "........................",
      ".@...............#......",
      "....................m...",
      "........................",
      "........................",
    ],
    {
      "@": { tile: 0, creature: "creature.courier", player: true },
      ".": { tile: 0 },
      "#": { tile: 1 },
      m: { tile: 0, creature: "creature.mutant" },
    },
  );
  start.location.entities[3] = {
    id: 3,
    position: { x: 2, y: 3 },
    terminal: "terminal.surveillance",
  };
  start.location.entities[4] = {
    id: 4,
    position: cameraPosition,
    object: "object.surveillanceCamera",
    camera: { angle: 90, channel: 1 },
  };
  start.location.entities[5] = {
    id: 5,
    position: { x: 20, y: 4 },
    object: "object.surveillanceCamera",
    camera: { angle: 90, channel: 2 },
  };
  return createGame({ start, content, seed: "surveillance" });
}

it("uses a directional feed with real walls, separate from the courier's vision", () => {
  const game = fixture();
  const { location, core } = game.state;
  const view = surveillanceVision(content, location, location.entities[4]!, core.time)!;
  expect(view.canSee(cameraPosition)).toBe(true);
  expect(view.canSee({ x: 16, y: 3 })).toBe(true);
  expect(view.canSee({ x: 17, y: 3 })).toBe(true);
  expect(view.canSee({ x: 18, y: 3 })).toBe(false);
  expect(view.canSee({ x: 14, y: 3 })).toBe(false);
  expect(game.inSight(cameraPosition)).toBe(false);
});

it("opens a feed, inspects, rotates and waits, and returns to the same terminal", () => {
  const game = fixture();
  const terminal = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(terminal, (draw) => draw());
  const position = game.state.location.entities[1]!.position;
  const explored = game.state.location.explored.slice();
  expect(game.execute({ ...player, turn: 1 }).ok).toBe(false);
  expect(game.execute({ type: "interact", actor: 1, target: 3 }).ok).toBe(true);
  const first = game.state.core.time;
  stack.push(createWorldScreen(stack, game, content, text));
  expect(terminal.toText()).toContain("Видеонаблюдение");
  expect(terminal.toText()).toContain("Камера 1");
  expect(terminal.cellAt(2, 3)?.bg).toBe("tech");
  expect(terminal.toText()).toContain("Подключена камера 1.");
  expect(terminal.cellAt(57, 11)).toMatchObject({ ch: ".", overlay: { ch: "◈", opacity: 0.3 } });
  expect(stack.showsCrt).toBe(true);
  expect(game.state.core.time).toBe(first);
  stack.handle({ type: "move", direction: "south" });
  expect(terminal.cellAt(57, 11)).toMatchObject({ ch: "m", overlay: { ch: "◈", opacity: 0.3 } });
  expect(game.state.location.entities[5]?.camera?.seen).toBeDefined();
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "inspect" });
  expect(terminal.toText()).toContain("Распознавание образов включено");
  const cursor = { color: "tech", opacity: 0.4, backgroundOnly: true };
  stack.handle({ type: "move", direction: "west" });
  expect(terminal.cellAt(56, 11)?.layers).toContainEqual(cursor);
  stack.handle({ type: "pointer", kind: "move", cell: { x: 58, y: 11 } });
  stack.handle({ type: "pointer", kind: "move", cell: { x: 2, y: 14 } });
  expect(terminal.cellAt(58, 11)?.layers).toContainEqual(cursor);
  stack.handle({ type: "pointer", kind: "leave" });
  expect(terminal.cellAt(58, 11)?.layers).toContainEqual(cursor);
  stack.handle({ type: "move", direction: "west" });
  expect(terminal.cellAt(57, 11)?.layers).toContainEqual(cursor);
  expect(terminal.toText()).toContain("Камера наблюдения");
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "move", direction: "south" });
  expect(game.state.location.entities[4]?.camera?.angle).toBe(90);
  expect(game.state.core.time).toBe(first);
  stack.handle({ type: "inspect" });
  expect(terminal.toText()).toContain("Распознавание образов выключено");
  stack.handle({ type: "move", direction: "east" });
  expect(game.state.location.entities[4]?.camera?.angle).toBe(105);
  expect(terminal.cellAt(58, 10)?.fg).toBe("memory");
  const afterTurn = game.state.core.time;
  expect(afterTurn).toBeGreaterThan(first);
  stack.handle({ type: "aimShot" });
  expect(game.state.core.time).toBe(afterTurn);
  stack.handle({ type: "wait" });
  expect(terminal.toText()).toContain("Получен следующий кадр.");
  expect(game.state.core.time - afterTurn).toBe(TICKS_PER_SECOND);
  expect(game.state.location.entities[4]?.camera?.angle).toBe(105);
  expect(game.state.location.entities[1]?.position).toEqual(position);
  expect(game.state.location.explored[cellIndex(cameraPosition, game.state.location.width)]).toBe(
    0,
  );
  expect(game.state.location.explored).toEqual(explored);
  stack.handle({ type: "cancel" });
  expect(terminal.toText()).toContain("Видеонаблюдение");
  expect(terminal.toText()).toContain("Камера 1");
});

it("replays camera commands deterministically and round-trips the rotated fixture", () => {
  function watch() {
    const game = fixture();
    expect(game.execute({ type: "interact", actor: 1, target: 3 }).ok).toBe(true);
    expect(game.execute({ ...player, camera: 2, turn: -1 }).ok).toBe(false);
    for (const turn of [-1, -1, 0, 1] as const) {
      const result = game.execute({ ...player, turn });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.events.some(({ type }) => type === "threatSpotted")).toBe(false);
      }
    }
    return game.snapshot();
  }
  const snapshot = watch();
  expect(watch()).toEqual(snapshot);
  const save = encodeSave("Surveillance", snapshot);
  const decoded = decodeSave(save, content);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  expect(loadGame(decoded.value.snapshot, content).snapshot()).toEqual(snapshot);
  expect(decodeSave(save.replace('"angle":75', '"angle":361'), content).ok).toBe(false);
});

it("replaces pending recognition text when the camera receives a new frame", () => {
  const game = fixture();
  const terminal = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(terminal, (draw) => draw());
  const animations: ((progress: number | undefined) => void)[] = [];
  let cancelled = 0;
  expect(game.execute({ type: "interact", actor: 1, target: 3 }).ok).toBe(true);
  stack.push(
    createWorldScreen(stack, game, content, text, {
      animateTerminalText: (_ms, paint) => {
        animations.push(paint);
        return () => {
          cancelled += 1;
        };
      },
    }),
  );
  animations[0]?.(0.5);
  stack.requestRender();
  expect(terminal.toText()).toContain("Подключена");
  expect(terminal.toText()).not.toContain("Подключена камера 1.");
  stack.handle({ type: "inspect" });
  animations[1]?.(0.5);
  stack.requestRender();
  expect(terminal.toText()).toContain("Распознавание об");
  stack.handle({ type: "wait" });
  expect(cancelled).toBe(2);
  animations[1]?.(1);
  stack.requestRender();
  expect(terminal.toText().split("\n")[22]).not.toMatch(/Распознавание|Получен/u);
  animations[2]?.(1);
  stack.requestRender();
  expect(terminal.toText()).toContain("Получен следующий кадр.");
});

it("loads the portable camera example and resumes movement of the saved camera", () => {
  const decoded = decodeSave(surveillanceSave, content);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, content);
  expect(game.state.location.entities[3]?.camera?.angle).toBe(75);
  expect(game.execute({ ...player, camera: 3, turn: 1 }).ok).toBe(true);
  expect(game.state.location.entities[3]?.camera?.angle).toBe(90);
  const remembered = decodeSave(rememberedSurveillanceSave, content);
  if (!remembered.ok) {
    throw new Error(remembered.reason);
  }
  expect(remembered.value.snapshot.locations[0]?.entities[3]?.camera?.seen).toEqual({ 2: 0 });
});

it("covers switches and some warehouses while keeping cameras out of washrooms and locker rooms", () => {
  let storage = 0;
  let sealedPosts = 0;
  const lockerLoot = new Set<string>();
  for (const seed of ["alpha", "beta"]) {
    const generated = prepareDungeonPreviews(content, generatedDungeons, "lab", seed);
    for (const depth of generated.depths) {
      const floor = generated.floor(depth)!;
      const { entities, graph, tiles } = floor;
      const devices = Object.values(entities);
      const cameras = cameraFeeds({ entities });
      const width = floor.definition.source.width;
      const station = devices.find(({ terminal }) => terminal === "terminal.surveillance")!;
      expect(station.position).toBeDefined();
      const guardRooms = floor.facility!.rooms.filter(({ role }) => role === "guard");
      expect(guardRooms).toHaveLength(1);
      const guard = guardRooms[0]!;
      for (const id of ["terminal.surveillance", "terminal.incidentJournal"]) {
        const entity = devices.find(({ terminal }) => terminal === id)!;
        expect(graph.byCell[cellIndex(entity.position!, width)]).toBe(guard.id);
      }
      for (const { position, staff, inventory } of devices.filter(
        ({ object }) => object === "object.staffLocker",
      )) {
        if (staff?.id.includes("-guard-")) {
          expect(graph.byCell[cellIndex(position!, width)]).toBe(guard.id);
          for (const item of inventory?.items ?? []) {
            lockerLoot.add(item.templateId);
          }
        }
      }
      const lock = devices.find(({ controls }) => controls?.circuit === "securityPost");
      if (lock) {
        sealedPosts += 1;
        expect(floor.power?.["securityPost"]).toBe(false);
        expect(
          guard.doors.every(
            (door) =>
              floor.doors[door]?.powered?.circuit === "securityPost" && !floor.doors[door]?.open,
          ),
        ).toBe(true);
        const open = reachableCells(floor.definition.source, floor.definition.entry, (cell) => {
          const door = floor.doors[cell];
          return door
            ? !door.locked && !door.powered
            : content.tiles[tiles[cell]!]?.passable === true;
        });
        expect(open.has(cellIndex(lock.position!, width))).toBe(true);
      }
      expect(floor.facility?.traces?.events.some(({ kind }) => kind === "fire")).toBe(false);
      expect(cameras.length).toBeGreaterThan(0);
      expect(cameras.map(({ channel }) => channel)).toEqual(cameras.map((_, i) => i + 1));
      expect(
        cameras.some(({ position }) =>
          devices.some(
            ({ controls, position: other }) =>
              !!controls &&
              !!other &&
              Math.abs(other.x - position.x) + Math.abs(other.y - position.y) === 1,
          ),
        ),
      ).toBe(true);
      for (const { position } of cameras) {
        const section = graph.byCell[cellIndex(position, width)]!;
        const room = floor.facility?.rooms[section];
        expect(room?.role).not.toMatch(/washroom|lockerRoom/i);
        expect(
          room?.cells.some((cell) => tiles[cell] === floor.theme.laboratoryAmenities?.lockerTile),
        ).not.toBe(true);
        storage += Number(room?.role === floor.theme.laboratoryAmenities?.storageRole);
      }
    }
  }
  expect(storage).toBeGreaterThan(0);
  expect(sealedPosts).toBeGreaterThan(0);
  for (const item of ["item.ammo", "item.baton", "item.pistol", "item.vest", "item.helmet"]) {
    expect(lockerLoot.has(item)).toBe(true);
  }
});
