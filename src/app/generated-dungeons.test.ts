import { expect, it, vi } from "vitest";
import { depotContent } from "../content/depot";
import { generatedDungeons, generationThemes } from "../content/dungeons";
import { overworld } from "../content/overworld";
import { createConsoleCommands } from "../dev/console-commands";
import { createTranslator } from "../i18n";
import { ruDevMessages } from "../locale/ru/dev";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { cellIndex, cellPoint } from "../sim/core/grid";
import { createRngState, Rng } from "../sim/core/rng";
import { loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { doorAt, tileAt } from "../sim/rules/terrain";
import { SAVE_VERSION } from "../sim/save/types";
import { decodeSave, encodeSave } from "../sim/save/codec";
import v26 from "../sim/save/examples/v26.json?raw";
import v27 from "../sim/save/examples/v27.json?raw";
import type { ContentRegistry } from "../sim/templates";
import { generateDungeon } from "../sim/world/generators/dungeon";
import type { GenerationTheme } from "../sim/world/generators/dungeon";
import { cardinalCells, reachableCells } from "../sim/world/generators/sections";
import { scriptText } from "../ui/script-text";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const text = createTranslator("ru", { ...ruMessages, ...ruDevMessages }, ruLexicon);
const content: ContentRegistry = depotContent;
const themes: Readonly<Record<string, GenerationTheme>> = generationThemes;
const factory = (seed: string) => createDepotGame(seed, { allowDevCommands: true });
const hero = { actor: 1 } as const;

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(JSON.stringify({ command, reason: result.reason }));
  }
  return result.events;
}

it.each(generatedDungeons)(
  "generates a coherent $id for 300 seeds",
  (definition) => {
    const { source, entry, exits, id } = definition;
    const { width, height, depth } = source;
    const theme = themes[source.theme]!;
    const hashes = new Set<string>();
    for (let seed = 0; seed < 300; seed += 1) {
      const make = () => generateDungeon(definition, theme, new Rng(createRngState(String(seed))));
      const { tiles, doors, entities, graph, locks, danger } = make();
      const fail = (message: string) => {
        throw new Error(`${id}, seed ${seed}: ${message}`);
      };
      const floor = (cell: number) => depotContent.tiles[tiles[cell]!]?.passable;
      const traversable = (cell: number) =>
        floor(cell) || doors[cell] !== undefined || tiles[cell] === theme.cache?.wall;
      const reachable = reachableCells(source, entry, traversable);
      if (
        tiles.length !== width * height ||
        !tiles.every((_, cell) => traversable(cell) === reachable.has(cell))
      ) {
        fail("disconnected terrain");
      }
      if (exits.some(({ position }) => !floor(cellIndex(position, width)))) {
        fail("exit in a wall");
      }
      const repeated = make();
      if (
        tiles.join(",") !== repeated.tiles.join(",") ||
        JSON.stringify(entities) !== JSON.stringify(repeated.entities) ||
        JSON.stringify(doors) !== JSON.stringify(repeated.doors)
      ) {
        fail("seed did not reproduce the layout");
      }
      hashes.add(tiles.join(","));
      const blockers = new Set(
        Object.values(entities)
          .filter(
            ({ terminal, object }) => terminal !== undefined || (object && object === theme.barrel),
          )
          .map(({ position }) => cellIndex(position!, width)),
      );
      const triggerPath = reachableCells(
        source,
        entry,
        (cell) =>
          (floor(cell) || !!doors[cell]) && doors[cell]?.locked !== true && !blockers.has(cell),
      );
      if (
        source.kind === "facility" &&
        (locks.length !== 2 ||
          exits.some(({ position }) => !triggerPath.has(cellIndex(position, width))))
      ) {
        fail("locked route or missing control");
      }
      for (const { door, control } of locks) {
        if (
          !doors[door]?.locked ||
          !cardinalCells(source, control).some((cell) => triggerPath.has(cell))
        ) {
          fail("inaccessible lock control");
        }
      }
      for (const door of Object.keys(doors).map(Number)) {
        const ends = cardinalCells(source, door).filter(traversable);
        if (
          ends.length !== 2 ||
          !graph.openings.some(
            ({ position, door: portal }) => portal && cellIndex(position, width) === door,
          )
        ) {
          fail("door without two connected sides");
        }
      }

      let area = 0;
      const assigned = new Set<number>();
      const adjacency = graph.sections.map(() => new Set<number>());
      for (const { a, b, position } of graph.openings) {
        const cell = cellIndex(position, width);
        if (
          a === b ||
          !reachable.has(cell) ||
          !cardinalCells(source, cell).some((next) => [a, b].includes(graph.byCell[next]!))
        ) {
          fail("invalid graph opening");
        }
        adjacency[a]!.add(b);
        adjacency[b]!.add(a);
      }
      const distances = new Map([[graph.byCell[cellIndex(entry, width)]!, 0]]);
      for (const [section, distance] of distances) {
        for (const neighbor of adjacency[section]!) {
          if (!distances.has(neighbor)) {
            distances.set(neighbor, distance + 1);
          }
        }
      }
      for (const section of graph.sections) {
        area += section.area;
        if (
          section.area !== section.cells.length ||
          section.distance !== distances.get(section.id)
        ) {
          fail("invalid graph section");
        }
        for (const point of section.cells) {
          const cell = cellIndex(point, width);
          if (assigned.has(cell) || graph.byCell[cell] !== section.id || !reachable.has(cell)) {
            fail("cell belongs to the wrong section");
          }
          assigned.add(cell);
        }
      }
      if (area !== reachable.size) {
        fail("missing graph cells");
      }

      let rounds = 0;
      let actualDanger = 0;
      const sites = new Set([
        cellIndex(entry, width),
        ...exits.map(({ position }) => cellIndex(position, width)),
      ]);
      for (const { position, templateId, item } of Object.values(entities)) {
        const cell = cellIndex(position!, width);
        if (!floor(cell) || sites.has(cell)) {
          fail("entity in a wall, exit or occupied cell");
        }
        sites.add(cell);
        if (templateId) {
          const spawn = [...theme.creatures, theme.boss].find(
            (candidate) => candidate?.id === templateId,
          );
          actualDanger += spawn?.cost ?? Infinity;
          if (
            content.creatures[templateId]?.startingItems?.some(
              (item) =>
                ["item.ammo", "item.shell", "item.rocket"].includes(item.templateId) ||
                ("loaded" in item && Number(item.loaded) > 0),
            )
          ) {
            fail("extra ammo in enemy inventory");
          }
        }
        if (item && theme.loot.some(({ id, ammo }) => id === item.templateId && ammo)) {
          rounds += item.count;
        }
      }
      if (
        rounds > theme.ammo ||
        actualDanger !== danger ||
        danger > theme.danger.base + (depth - 1) * theme.danger.perFloor
      ) {
        fail("spawn budget exceeded");
      }
    }
    expect(hashes.size).toBe(300);
  },
  20_000,
);

it("generates the biggest floor with room to spare in the turn budget", () => {
  const definition = generatedDungeons.find(({ id }) => id === "location.research.4")!;
  const theme = themes[definition.source.theme]!;
  generateDungeon(definition, theme, new Rng(createRngState("warmup")));
  const times = Array.from({ length: 10 }, (_, seed) => {
    const rng = new Rng(createRngState(String(seed)));
    const started = performance.now();
    generateDungeon(definition, theme, rng);
    return performance.now() - started;
  });
  expect(times.sort((a, b) => a - b)[5]).toBeLessThan(100);
});

it("travels from the atlas to every lab floor and replays the saved return trip", () => {
  const game = factory("research-travel");
  run(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  run(game, { ...hero, type: "dev.goto", location: overworld.id });
  const site = game.state.core.world!.sites!["site.research"]!;
  run(game, { ...hero, type: "dev.teleport", to: site.position });
  run(game, { ...hero, type: "travel" });
  const visitExit = (game: Game, kind: "down" | "up" | "overworld") => {
    const exit = Object.values(game.state.location.exits ?? {}).find((exit) => exit.kind === kind)!;
    run(game, { ...hero, type: "dev.killGroup", scope: "all" });
    const here = game.state.location.entities[hero.actor]!.position!;
    expect(here.x).toBe(exit.position.x);
    const delta = Math.sign(exit.position.y - here.y);
    for (let y = here.y; y !== exit.position.y; y += delta) {
      run(game, { ...hero, type: "move", direction: delta > 0 ? "south" : "north" });
      expect(game.state.location.entities[hero.actor]?.position).toEqual({
        x: here.x,
        y: y + delta,
      });
    }
    run(game, { ...hero, type: "travel" });
    expect(game.state.location.id).toBe(exit.destination);
    expect(game.state.location.entities[hero.actor]?.position).toEqual(exit.arrival);
  };
  for (let floor = 1; floor < 4; floor += 1) {
    expect(game.state.location.id).toBe(`location.research.${floor}`);
    visitExit(game, "down");
  }
  expect(game.state.location.id).toBe("location.research.4");
  expect(
    Object.values(game.state.location.entities).some(
      ({ templateId }) => templateId === "creature.heavyCyborg",
    ),
  ).toBe(true);
  const saved = decodeSave(encodeSave("lab four", game.snapshot()), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const restored = loadGame(saved.value.snapshot, depotContent, { allowDevCommands: true });
  for (const current of [game, restored]) {
    for (let floor = 4; floor > 1; floor -= 1) {
      visitExit(current, "up");
    }
    visitExit(current, "overworld");
  }
  expect(restored.snapshot()).toEqual(game.snapshot());
});

it("unlocks a generated vault with the code from its mail and opens the other door with its lever", () => {
  const game = factory("generated-locks");
  run(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  run(game, { ...hero, type: "dev.goto", location: "location.ship" });
  const { location } = game.state;
  const objects = Object.values(location.entities);
  const by = (position: NonNullable<(typeof objects)[number]["position"]>) =>
    cardinalCells(location, cellIndex(position, location.width))
      .map((cell) => cellPoint(cell, location.width))
      .find(
        (point) =>
          tileAt(depotContent, location, point)?.passable && game.actorAt(point) === undefined,
      )!;
  const [keypadCell, keypad] = Object.entries(location.doors!).find(([, door]) => door.codeLock)!;
  const code = game.state.core.flags?.[keypad.codeLock!.codeKey];
  expect(code).toMatch(/^\d{4}$/u);
  const terminal = objects.find(
    ({ terminal }) =>
      terminal && content.terminals?.[terminal]?.mail.some(({ id }) => id === "access"),
  )!;
  run(game, { ...hero, type: "dev.teleport", to: by(terminal.position!) });
  run(game, { ...hero, type: "interact", target: terminal.position! });
  const mail = content.terminals?.[terminal.terminal!]?.mail.find(({ id }) => id === "access");
  if (!mail) {
    throw new Error("Missing vault access mail.");
  }
  expect(scriptText(text, depotContent, game.state, mail)).toContain(String(code));
  run(game, { ...hero, type: "endInteraction" });
  const keypadAt = cellPoint(Number(keypadCell), location.width);
  run(game, { ...hero, type: "dev.teleport", to: by(keypadAt) });
  run(game, { ...hero, type: "interact", target: keypadAt });
  for (const digit of String(code)) {
    run(game, { ...hero, type: "keypadPress", digit: Number(digit) });
  }
  run(game, { ...hero, type: "keypadSubmit" });
  expect(doorAt(game.state.location, keypadAt)?.open).toBe(true);
  run(game, { ...hero, type: "endInteraction" });
  const lever = objects.find(({ object }) => object === "object.facilityLever")!;
  const leverDoor = Object.entries(location.doors!).find(
    ([, door]) => door.tag === "facility.maintenance",
  )!;
  run(game, { ...hero, type: "dev.teleport", to: by(lever.position!) });
  run(game, { ...hero, type: "interact", target: lever.position! });
  expect(doorAt(game.state.location, cellPoint(Number(leverDoor[0]), location.width))?.open).toBe(
    true,
  );
});

it("adds the new sites to a version 26 atlas and retains explored terrain", () => {
  const game = factory("old-dungeons");
  run(game, { ...hero, type: "dev.goto", location: "location.lab.1" });
  run(game, { ...hero, type: "dev.goto", location: overworld.id });
  const snapshot = game.snapshot();
  const world = snapshot.core.world!;
  const ids = new Set(generatedDungeons.map(({ id }) => id));
  for (const id of ids) {
    delete world.locations[id];
  }
  for (const site of overworld.additionalSites) {
    delete world.sites?.[site.id];
  }
  const omitNewExits = <T extends { destination: string }>(list: readonly T[]) =>
    list.filter(({ destination }) => !ids.has(destination));
  const atlas = world.locations[overworld.id]!;
  world.locations[overworld.id] = { ...atlas, exits: omitNewExits(atlas.exits) };
  const map = snapshot.locations.find(({ id }) => id === overworld.id)!;
  map.exits = Object.fromEntries(
    Object.entries(map.exits ?? {}).filter(([, { destination }]) => !ids.has(destination)),
  );
  const previous = encodeSave("before the new dungeons", snapshot).replace(
    `"saveVersion":${SAVE_VERSION}`,
    '"saveVersion":26',
  );
  const saved = decodeSave(previous, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const original = saved.value.snapshot;
  const upgraded = upgradeDepotSave(original);
  expect(Object.keys(upgraded.core.world!.sites!)).toEqual(
    expect.arrayContaining(["site.sewer", "site.research", "site.ship"]),
  );
  expect(upgraded.core.world!.sites).toMatchObject(original.core.world!.sites!);
  for (const map of original.locations) {
    expect(upgraded.locations.find(({ id }) => id === map.id)).toMatchObject({
      tiles: map.tiles,
      explored: map.explored,
      entities: map.entities,
    });
  }
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
  expect(decodeSave(encodeSave("upgraded", upgraded), depotContent).ok).toBe(true);
});

it("prints the same seeded previews from the console without changing game state", async () => {
  const game = factory("dungeon-previews");
  const original = game.snapshot();
  const output = vi.fn();
  const console = createConsoleCommands({
    content: depotContent,
    text,
    activeGame: () => game,
    execute: run,
    output,
    clear: () => {},
    actorUnderPointer: () => undefined,
    setChannel: () => {},
    replaySave: () => {},
    replayLoad: async () => false,
  });
  for (const [command, name] of [
    ["gen sewer", "Коллектор"],
    ["gen lab 4", "Исследовательский комплекс"],
    ["gen ship", "Обломки корабля"],
  ] as const) {
    output.mockClear();
    await console.run(command);
    expect(output.mock.calls[0]?.[0]).toContain(name);
    const preview = [...output.mock.calls];
    output.mockClear();
    await console.run(command);
    expect(output.mock.calls).toEqual(preview);
  }
  await console.run("gen lab 5");
  expect(output).toHaveBeenLastCalledWith(expect.stringContaining("gen lab [depth]"));
  expect(game.snapshot()).toEqual(original);
});

it("reads both new generator source tags from a portable save", () => {
  const saved = decodeSave(v27, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const world = saved.value.snapshot.core.world!;
  expect(world.locations["location.sewer"]?.source.kind).toBe("maze");
  expect(world.locations["location.ship"]?.source.kind).toBe("facility");
  expect(decodeSave(encodeSave(saved.value.name, saved.value.snapshot), depotContent)).toEqual(
    saved,
  );
  const malformed = v27.replace('"passageWidth": 1', '"passageWidth": 0');
  expect(decodeSave(malformed, depotContent)).toEqual({ ok: false, reason: "save.invalid" });
  const old = decodeSave(v26, depotContent);
  if (old.ok) {
    const updated = upgradeDepotSave(old.value.snapshot);
    expect(updated.core.world?.sites).toEqual(old.value.snapshot.core.world?.sites);
    expect(updated.locations[0]?.tiles).toEqual(old.value.snapshot.locations[0]?.tiles);
  }
});
