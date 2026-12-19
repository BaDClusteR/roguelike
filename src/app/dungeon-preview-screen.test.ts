import { expect, it } from "vitest";
import { depot, depotContent } from "../content/depot";
import { generatedDungeons, generationThemes } from "../content/dungeons";
import { depotWorld } from "../content/world";
import { dungeonLinks, inspectFloor } from "../dev/dungeon-inspection";
import type { IncidentPlaybackClock } from "../dev/containment-replay-screen";
import { dungeonProjection } from "../dev/dungeon-projection";
import { createDevSession } from "../dev/session";
import { createTranslator } from "../i18n";
import { ruDevMessages } from "../locale/ru/dev";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { cellIndex, cellPoint } from "../sim/core/grid";
import { createGame, loadGame } from "../sim/game";
import type { GameSnapshot } from "../sim/save/types";
import type { ContentRegistry } from "../sim/templates";
import { buildStart } from "../sim/world/build-location";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", { ...ruMessages, ...ruDevMessages }, ruLexicon);

function mount(
  seed: string,
  halfBlocks = true,
  content: ContentRegistry = depotContent,
  saved?: GameSnapshot,
  clock?: IncidentPlaybackClock,
) {
  const term = new MemoryTerminal(80, 25, halfBlocks);
  const stack = new ScreenStack(term, (draw) => draw());
  const session = createDevSession({
    stack,
    content,
    text,
    now: clock?.now ?? (() => 0),
    animate: clock?.animate,
    actorUnderPointer: () => undefined,
    show: () => {},
    create: (currentSeed) =>
      createGame({
        content,
        seed: currentSeed ?? seed,
        start: buildStart(depot),
        world: depotWorld,
        allowDevCommands: true,
      }),
    restore: (snapshot) => loadGame(snapshot, content, { allowDevCommands: true }),
    saveFile: () => {},
    selectFile: async () => undefined,
  });
  const game = saved ? session.restoreGame(saved) : session.startGame(seed);
  session.handle({ type: "devConsole" });
  function command(value: string) {
    stack.handle({ type: "paste", text: value });
    stack.handle({ type: "confirm" });
  }
  return { term, stack, game, command };
}

it("opens the breach replay, plays turns and scrubs without changing the inspection game", () => {
  let time = 0;
  let paint: ((progress: number) => void) | undefined;
  const clock: IncidentPlaybackClock = {
    now: () => time,
    animate: (_duration, frame) => {
      paint = frame;
      return () => {
        paint = undefined;
      };
    },
  };
  const simulationContent: ContentRegistry = {
    ...depotContent,
    generationThemes: {
      ...generationThemes,
      researchWithInterconnectedFloors: generationThemes.researchWithDistantGuard,
      researchWithInterconnectedBreach: {
        ...generationThemes.researchWithRoomMazesBreach,
        containmentAftermath: undefined,
        laboratoryLayout: undefined,
      },
    },
  };
  const { term, stack, command, game } = mount("beta", true, simulationContent, undefined, clock);
  const before = game.snapshot();
  term.resize(50, 25);
  command("gen view lab");
  expect(term.toText()).toContain("R — предыстория");
  stack.handle({ type: "reload" });
  expect(term.toText()).toContain("Мирная смена · ход 0");
  stack.handle({ type: "wait" });
  time += 125;
  paint?.(0.125);
  expect(term.toText()).toContain("Мирная смена · ход 1");
  stack.handle({ type: "scrollText", delta: 1 });
  expect(term.toText()).toContain("Тревога · прорыв");
  expect(term.toText()).toMatch(/Волна 1\/[6-8] · прорвалось 5/u);
  expect(paint).toBeUndefined();
  stack.handle({ type: "pointer", kind: "click", cell: { x: 2, y: term.rows - 4 } });
  expect(term.toText()).toContain("Мирная смена · ход 0");
  stack.handle({ type: "pointer", kind: "click", cell: { x: term.cols - 3, y: term.rows - 4 } });
  expect(term.toText()).toContain("После прорыва");
  stack.handle({ type: "cancel" });
  expect(term.toText()).toContain("ОСМОТР ГЕНЕРАЦИИ");
  expect(game.snapshot()).toEqual(before);
});

it("opens the current generator from a save with compact laboratory definitions", () => {
  const saved = createDepotGame("alpha").snapshot();
  const index = saved.core.world!.locations;
  for (const [id, definition] of Object.entries(index)) {
    const { source } = definition;
    if (source.kind !== "facility" || source.layout !== "laboratory") {
      continue;
    }
    const height = 39 + source.depth * 8;
    index[id] = {
      ...definition,
      source: { ...source, width: 43 + source.depth * 6, height },
      exits: definition.exits.map((exit) =>
        exit.kind === "down"
          ? { ...exit, position: { x: 2, y: height - 4 } }
          : exit.kind === "up"
            ? { ...exit, arrival: { x: 2, y: height - 12 } }
            : exit,
      ),
    };
  }
  const { term, game, stack, command } = mount("alpha", true, depotContent, saved);
  expect(game.execute({ type: "dev.goto", actor: 1, location: "location.research.1" }).ok).toBe(
    true,
  );
  expect(game.state.location).toMatchObject({ width: 49, height: 47 });
  const before = game.snapshot();
  command("gen view lab");
  const fresh = createDepotGame("alpha").state.core.world!.locations;
  for (const depth of [1, 2, 3, 4]) {
    stack.handle({ type: "selectNumber", number: depth });
    const source = fresh[`location.research.${depth}`]!.source;
    expect(source.kind).toBe("facility");
    if (source.kind === "facility") {
      expect(term.toText()).toContain(`${source.width}×${source.height}`);
    }
  }
  stack.handle({ type: "cancel" });
  expect(game.snapshot()).toEqual(before);
});

it("shows blood and soot in the aftermath inspection without opening a replay", () => {
  const { term, command } = mount("beta");
  command("gen view lab");
  expect(term.toText()).not.toContain("R — предыстория");
  const raw = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", "beta").floor(1)!;
  const floor = inspectFloor(depotContent, raw);
  expect(
    floor.cells.some(({ color, background }) => color === "corpse" && background === "bloodPool"),
  ).toBe(true);
  expect(floor.cells.some(({ color, ch }) => color === "danger" && ch === ".")).toBe(true);
  expect(floor.cells.some(({ color }) => color === "soot")).toBe(true);
});

function clickText(term: MemoryTerminal, stack: ScreenStack, line: string) {
  const row = term
    .toText()
    .split("\n")
    .findIndex((value) => value.includes(line));
  expect(row).toBeGreaterThanOrEqual(0);
  const x = term.toText().split("\n")[row]!.indexOf(line);
  stack.handle({ type: "pointer", kind: "click", cell: { x, y: row } });
}

function clickMap(
  term: MemoryTerminal,
  stack: ScreenStack,
  floor: { width: number; height: number },
  cell: number,
  doubleClick = false,
) {
  const width = term.cols - Math.min(39, Math.floor(term.cols * 0.35)) - 4;
  const { area, toPixel, density } = dungeonProjection(
    { x: 2, y: 3, width, height: term.rows - 6 },
    floor,
    true,
    { x: 0, y: 0 },
    term.supportsHalfBlocks,
  );
  const pixel = toPixel(cellPoint(cell, floor.width));
  stack.handle({
    type: "pointer",
    kind: "click",
    cell: {
      x: area.x + pixel.x,
      y: area.y + Math.floor(pixel.y / density),
      ...(density === 2 && pixel.y % 2 ? { lowerHalf: true as const } : {}),
    },
    ...(doubleClick ? { doubleClick: true } : {}),
  });
}

it("uses the surveillance terminal from the floor inspector without changing the live game", () => {
  let paint: ((progress: number) => void) | undefined;
  const { term, stack, game, command } = mount("alpha", true, depotContent, undefined, {
    now: () => 0,
    animate: (_duration, frame) => {
      paint = frame;
      return () => {
        paint = undefined;
      };
    },
  });
  const before = game.snapshot();
  command("gen view lab");
  const floor = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", "alpha").floor(1)!;
  const source = floor.definition.source;
  const station = Object.values(floor.entities).find(
    ({ terminal }) => terminal === "terminal.surveillance",
  )!;
  clickMap(term, stack, source, cellIndex(station.position!, source.width), true);
  expect(term.toText()).toContain("Видеонаблюдение");
  expect(term.toText()).toContain("Распознавание");
  paint?.(0.5);
  expect(term.toText()).toContain("Подключена");
  expect(term.toText()).not.toContain("Подключена камера 1.");
  paint?.(1);
  expect(term.toText()).toContain("Подключена камера 1.");
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "cancel" });
  expect(term.toText()).toContain("Видеонаблюдение");
  stack.handle({ type: "cancel" });
  expect(term.toText()).toContain("ОСМОТР ГЕНЕРАЦИИ");
  expect(game.snapshot()).toEqual(before);
});

it("opens a seeded whole-floor map and follows a trace dependency in either direction", () => {
  const { term, stack, game, command } = mount("alpha");
  const before = game.snapshot();
  command("gen view lab");
  expect(stack.wantsTab).toBe(true);
  expect(term.toText()).toContain("ОСМОТР ГЕНЕРАЦИИ");
  expect(term.toText()).toContain("Сид alpha");
  expect(term.toText()).toContain("▀");
  expect(term.toText()).toMatchSnapshot("whole floor");

  const preview = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", "alpha").floor(1)!;
  const dependency = preview.facility?.traces?.patterns.find(
    ({ dependency }) => dependency?.method === "code" && dependency.holder !== dependency.clue,
  )?.dependency;
  expect(dependency).toBeDefined();
  const floor = preview.definition.source;
  clickMap(term, stack, floor, dependency!.barrier);
  expect(term.toText()).toContain(`Кодовый замок · ${dependency!.code}`);
  expect(term.toText()).toContain("› Улика");
  clickText(term, stack, "› Источник");
  expect(term.toText()).toContain("Кодовый замок");
  clickText(term, stack, "› Цель");
  expect(term.toText()).toContain("Запертая дверь");

  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Масштаб 1:1");
  expect(term.toText()).toContain("═");
  expect(term.toColorMap()).toContain("psi/psiDim");
  expect(term.toText()).toMatchSnapshot("selected door at 1:1");
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toContain("Масштаб 1:1 · Зоны");
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toContain("Доступно от входа");
  const beforePan = term.toText();
  stack.handle({ type: "move", direction: "south" });
  expect(term.toText()).not.toEqual(beforePan);
  stack.handle({ type: "selectNumber", number: 2 });
  expect(term.toText()).toContain("уровень 2");
  stack.handle({ type: "cancel" });
  expect(term.toText()).toContain("> gen view lab");
  expect(stack.wantsText).toBe(true);
  expect(game.snapshot()).toEqual(before);
});

it("shows a staff member's intent, route events and outcome on their remains", () => {
  const { term, stack, command } = mount("beta");
  const preview = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", "beta").floor(1)!;
  const route = preview.facility!.traces!.routes!.find(
    ({ outcome, events }) => outcome === "enRoute" && events.some(({ kind }) => kind === "wound"),
  )!;
  const grid = preview.definition.source;
  term.resize(grid.width + 46, Math.ceil(grid.height / 2) + 8);
  command("gen view lab");
  clickMap(term, stack, grid, route.end);
  const card = term.toText();
  expect(card).toContain("Маршрут при тревоге");
  expect(card).toContain("Ранение");
  expect(card).toContain("Гибель на маршруте");
  expect(card.indexOf("Маршрут при тревоге")).toBeLessThan(card.indexOf("Ранение"));
  expect(card.indexOf("Ранение")).toBeLessThan(card.indexOf("Гибель на маршруте"));
  expect(card).not.toContain("trace.shift.first");
});

it("connects a powered lift to the main switch on another floor", { tags: "slow" }, () => {
  const { term, stack, command } = mount("depot", false);
  command("gen view lab 1 alpha");
  expect(term.toText()).toContain("Сид alpha");
  expect(term.toText()).toContain("█");

  const generator = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", "alpha");
  const floors = generator.depths.map((depth) =>
    inspectFloor(depotContent, generator.floor(depth)!),
  );
  const first = floors[0]!;
  const links = dungeonLinks(depotContent, floors, "alpha");
  const lift = [...first.exitsByCell].find(([, exit]) => exit.kind === "lift")!;
  const link = links.find(
    ({ method, target }) =>
      method === "power" && target.floor === first.depth && target.cell === lift[0],
  )!;
  expect(link.holder.floor).toBe(4);

  term.resize(130, 54);
  const { area, toPixel } = dungeonProjection(
    { x: 2, y: 3, width: 87, height: 48 },
    first,
    true,
    first.definition.entry,
    false,
  );
  const point = toPixel(lift[1].position);
  stack.handle({
    type: "pointer",
    kind: "click",
    cell: { x: area.x + point.x, y: area.y + point.y },
  });
  expect(term.toText()).toContain("Лифт");
  expect(term.toText()).toContain("› Источник Рубильник (выкл.) [эт. 4");
  clickText(term, stack, "› Источник Рубильник");
  expect(term.toText()).toContain("Питание выключено · главный контур");
  expect(term.toText()).toContain("› Цель Лифт [эт. 1");
  stack.handle({ type: "interact" });
  expect(term.toText()).toContain("Питание включено · главный контур");
  expect(term.toText()).toContain("Рубильник (вкл.)");
  clickText(term, stack, "› Цель Лифт");
  expect(term.toText()).toContain("Питание включено · главный контур");
});

it("uses the in-game floor layout and access data and supports previews without story content", () => {
  const game = createDepotGame("alpha", { allowDevCommands: true });
  const floors = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", "alpha");
  const raw = floors.floor(1)!;
  expect(game.execute({ type: "dev.goto", actor: 1, location: raw.definition.id }).ok).toBe(true);
  expect(raw.tiles).toEqual(game.state.location.tiles);
  expect(game.state.location.facility).toMatchObject(raw.facility!);
  expect(raw.power).toEqual(game.state.location.power);
  const floor = inspectFloor(depotContent, raw);
  expect(floor.reachable.has(floor.at(raw.definition.entry))).toBe(true);
  const generatedCode = dungeonLinks(depotContent, [floor], "alpha").find(
    (link) => link.method === "code" && !link.clue,
  );
  const door = floor.doors[generatedCode!.target.cell]!;
  expect(generatedCode?.code).toEqual(game.state.core.flags?.[door.codeLock!.codeKey]);
  expect(floor.reachable.has(generatedCode!.target.cell)).toBe(false);
  const withoutPower = inspectFloor(depotContent, {
    ...raw,
    power: Object.fromEntries(Object.keys(raw.power ?? {}).map((circuit) => [circuit, false])),
  });
  const poweredDoor = Object.keys(raw.doors)
    .map(Number)
    .find((cell) => raw.doors[cell]?.powered)!;
  const poweredTerminal = Object.values(raw.entities).find(
    ({ terminal, powered }) => terminal && powered,
  )!;
  expect(withoutPower.cells[poweredDoor]?.color).toBe("powerOff");
  expect(withoutPower.cells[floor.at(poweredTerminal.position!)]?.color).toBe("powerOff");

  const { term, command } = mount("alpha");
  command("gen view sewer");
  expect(term.toText()).toContain("Коллектор");
  expect(term.toText()).not.toContain("undefined");
});

it("reads the actual PDA and terminal mail and uses the code keypad in a private inspection", async () => {
  const { term, stack, game, command } = mount("alpha");
  const before = game.snapshot();
  term.resize(200, 85);
  command("gen view lab");
  const raw = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", "alpha").floor(1)!;
  const grid = raw.definition.source;
  const dependency = raw.facility?.traces?.patterns.find(
    ({ dependency }) =>
      dependency?.method === "code" &&
      Object.values(raw.entities).some(
        ({ position, item, readable }) =>
          position &&
          cellIndex(position, grid.width) === dependency.holder &&
          (item?.readable || readable),
      ),
  )?.dependency;
  expect(dependency).toBeDefined();
  clickMap(term, stack, grid, dependency!.holder, true);
  expect(term.toText()).toContain(dependency!.code);
  expect(stack.showsCrt).toEqual({ pda: { x: 60, y: 28, width: 80, height: 25 } });
  expect(term.toText()).toContain("ОСМОТР ГЕНЕРАЦИИ");
  expect(term.cellAt(0, 0)?.layers?.at(-1)?.color).toBe("restDark");
  stack.handle({ type: "cancel" });
  clickMap(term, stack, grid, dependency!.barrier, true);
  expect(term.toText()).toMatch(/⌫ +0 +↵/u);
  for (const digit of dependency!.code!) {
    stack.handle({ type: "selectNumber", number: Number(digit) });
  }
  stack.handle({ type: "confirm" });
  stack.handle({ type: "cancel" });
  expect(term.toText()).toContain("Открытая дверь");
  expect(term.toText()).toContain("Дверь открылась.");
  stack.handle({ type: "interact" });
  expect(term.toText()).toContain("Дверь закрылась.");

  const terminal = raw.locks.find(({ door }) => raw.doors[door]?.codeLock)!;
  clickMap(term, stack, grid, terminal.control, true);
  const terminalEntity = Object.values(raw.entities).find(
    ({ position, terminal: id }) => id && cellIndex(position!, grid.width) === terminal.control,
  );
  const circuit = terminalEntity?.powered?.circuit;
  if (circuit && raw.power?.[circuit] === false) {
    expect(term.toText()).toContain("Нет питания.");
    const powerSwitch = Object.values(raw.entities).find(
      ({ controls }) => controls?.circuit === circuit,
    )!;
    clickMap(term, stack, grid, cellIndex(powerSwitch.position!, grid.width), true);
    clickMap(term, stack, grid, terminal.control, true);
  }
  expect(term.toText()).toContain("ТЕМА");
  expect(term.toText()).toContain("ОТ");
  stack.handle({ type: "cancel" });
  const lever = raw.locks.find(({ door }) => raw.doors[door]?.tag)!;
  clickMap(term, stack, grid, lever.door, true);
  expect(term.toText()).toContain("Дверь заперта.");
  clickMap(term, stack, grid, lever.control, true);
  clickMap(term, stack, grid, lever.door);
  expect(term.toText()).toContain("Открытая дверь");
  expect(game.snapshot()).toEqual(before);
  stack.handle({ type: "cancel" });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  command("gen view lab");
  clickMap(term, stack, grid, dependency!.barrier);
  expect(term.toText()).toContain("Запертая дверь");
});

it(
  "honors access cards and displays a creature's in-game color and health",
  { tags: "slow" },
  () => {
    function findFloor() {
      for (const seed of [
        "alpha",
        "beta",
        "gamma",
        "delta",
        "epsilon",
        "facility-card",
        "preview-card",
      ]) {
        const previews = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", seed);
        for (const depth of previews.depths) {
          const raw = previews.floor(depth)!;
          const dependency = raw.facility?.traces?.patterns.find(
            ({ dependency }) =>
              dependency?.method === "key" &&
              Object.values(raw.entities).some(
                ({ position, container }) =>
                  position &&
                  container &&
                  cellIndex(position, raw.definition.source.width) === dependency.holder,
              ),
          )?.dependency;
          if (
            dependency &&
            Object.values(raw.entities).some(({ templateId }) => templateId === "creature.mutant")
          ) {
            return { seed, depth, raw, dependency };
          }
        }
      }
      throw new Error("No floor with both a key card and a mutant.");
    }
    const { raw, depth, seed, dependency } = findFloor();
    const grid = raw.definition.source;
    const { term, stack, command } = mount(seed, true, {
      ...depotContent,
      creatures: {
        ...depotContent.creatures,
        "creature.mutant": {
          ...depotContent.creatures["creature.mutant"]!,
          startingItems: [{ templateId: "item.bandage", count: 2 }],
        },
      },
    });
    term.resize(grid.width + 46, Math.ceil(grid.height / 2) + 8);
    command(`gen view lab ${depth}`);
    clickMap(term, stack, grid, dependency.barrier, true);
    expect(term.toText()).toContain("Дверь заперта.");
    clickMap(term, stack, grid, dependency.holder, true);
    expect(term.toText()).toMatch(/ОБЫСК|ШКАФЧИК/u);
    stack.handle({ type: "confirm" });
    stack.handle({ type: "commitTrade" });
    expect(term.toText()).toContain("Вещи переданы.");
    stack.handle({ type: "cancel" });
    clickMap(term, stack, grid, dependency.barrier, true);
    expect(term.toText()).toContain("Открытая дверь");

    const mutant = Object.values(raw.entities).find(
      ({ templateId }) => templateId === "creature.mutant",
    )!;
    const mutantCell = cellIndex(mutant.position!, grid.width);
    clickMap(term, stack, grid, mutantCell);
    expect(term.toText()).toContain("Мутант");
    expect(term.toText()).toContain("Здоровье");
    expect(term.toText()).toContain("Рюкзак");
    expect(term.toText()).toContain("Бинт ×2");
    stack.handle({ type: "confirm" });
    const glyph = term
      .toText()
      .split("\n")
      .flatMap((row, y) => [...row].flatMap((ch, x) => (ch === "m" ? [term.cellAt(x, y)] : [])));
    expect(glyph).toContainEqual(expect.objectContaining({ fg: "hostile", bg: "selection" }));
  },
);

it("shows the original route and detour costs in both preview scales", () => {
  const { term, stack, game, command } = mount("alpha");
  const before = game.snapshot();
  const preview = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", "alpha").floor(1)!;
  const grid = preview.definition.source;
  command("gen view lab");
  for (let i = 0; i < 3; i += 1) {
    stack.handle({ type: "switchPanel" });
  }
  expect(term.toText()).toContain("Удалённость от маршрута");
  expect(term.toText()).toContain("Длина маршрута");
  expect(term.toColorMap()).toContain("routeMain");
  term.resize(grid.width + 46, Math.ceil(grid.height / 2) + 9);
  const route = preview.route!;
  const far = route.distance.indexOf(route.maximum);
  clickMap(term, stack, grid, far);
  expect(term.toText()).toContain(`До клетки · ${route.maximum}`);
  expect(term.toColorMap()).toContain("routeReturn");
  clickMap(term, stack, grid, route.path[0]!);
  expect(term.toText()).toContain("Основной маршрут");
  stack.handle({ type: "confirm" });
  expect(term.toColorMap()).toContain("routeMain/techDim");
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toContain("Масштаб 1:1 · Объекты");
  expect(game.snapshot()).toEqual(before);
});
