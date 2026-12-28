import { expect, it } from "vitest";
import { depot, depotContent } from "../content/depot";
import { depotWorld } from "../content/world";
import { overworld } from "../content/overworld";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { DIRECTIONS, step } from "../sim/core/geometry";
import { cellIndex, neighbors } from "../sim/core/grid";
import { TICKS_PER_MINUTE } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { doorAt, tileAt } from "../sim/rules/terrain";
import { decodeSave, encodeSave } from "../sim/save/codec";
import v25 from "../sim/save/examples/v25.json?raw";
import v26 from "../sim/save/examples/v26.json?raw";
import { SAVE_VERSION } from "../sim/save/types";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import type { ContentRegistry } from "../sim/templates";
import { buildLocation, buildStart } from "../sim/world/build-location";
import { encounterLocation, installOverworld } from "../sim/world/overworld";
import { localWeather, weatherModifier } from "../sim/world/weather";
import type { WorldIndex } from "../sim/world/world";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { quickestWay } from "../ui/screens/walk-route";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const actor = 1;
const travel = { type: "travel", actor } as const;
const text = createTranslator("ru", ruMessages, ruLexicon);
const goto = (location: string) => ({ type: "dev.goto", actor, location }) as const;
const tp = (to: { x: number; y: number }) => ({ type: "dev.teleport", actor, to }) as const;

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(JSON.stringify({ command, reason: result.reason }));
  }
  return result.events;
}

function gameFor(seed: string, encounters: "never" | "always") {
  const chance = encounters === "always" ? 100 : 0;
  const content: ContentRegistry = {
    ...depotContent,
    overworld: {
      ...overworld,
      encounters: Object.fromEntries(
        Object.entries(overworld.encounters).map(([kind, profile]) => [
          kind,
          { ...profile, chance },
        ]),
      ),
    },
  };
  return createGame({
    content,
    seed,
    start: buildStart(depot),
    world: depotWorld,
    allowDevCommands: true,
  });
}

function index(seed: string) {
  const world: WorldIndex = {
    locations: Object.fromEntries(
      depotWorld.map((location) => [location.id, { ...location, generated: false, revision: 0 }]),
    ),
  };
  installOverworld(world, overworld, seed, depot.id);
  const atlas = world.locations[overworld.id]!;
  if (atlas.source.kind !== "map") {
    throw new Error("Atlas is missing its landscape.");
  }
  return { world, atlas, map: buildLocation(atlas.source.map) };
}

it("generates connected land and terrain-appropriate sites for a hundred seeds", () => {
  const layouts = new Set<string>();
  const ruinsWidths = new Set<number>();
  for (let i = 0; i < 100; i += 1) {
    const seed = `atlas-${i}`;
    const { world, atlas, map } = index(seed);
    const at = (point: { x: number; y: number }) => cellIndex(point, map.width);
    const visited = new Set([at(atlas.entry)]);
    const cells = [atlas.entry];
    for (const point of cells) {
      for (const neighbor of neighbors(map, point)) {
        if (!visited.has(at(neighbor)) && tileAt(depotContent, map, neighbor)?.passable) {
          visited.add(at(neighbor));
          cells.push(neighbor);
        }
      }
    }
    expect(cells.length).toBeGreaterThan(180);
    expect(cells.length).toBe(
      [...map.tiles].filter((tile) => depotContent.tiles[tile]?.passable).length,
    );
    for (const { id, kind, position } of Object.values(world.sites ?? {})) {
      expect(visited.has(at(position)), `${seed}: ${id}`).toBe(true);
      if (kind === "cave" || kind === "laboratory") {
        expect(map.tiles[at(position)]).toBe(overworld.landscape.hill);
      } else if (kind === "settlement") {
        expect(map.tiles[at(position)]).toBe(overworld.landscape.plain);
        expect(
          neighbors(map, position).some(
            (cell) => map.tiles[at(cell)] === overworld.landscape.water,
          ),
        ).toBe(true);
      }
    }
    const ruins = world.locations["location.roadsideRuins"]?.source;
    if (ruins?.kind === "rooms") {
      ruinsWidths.add(ruins.width);
    }
    layouts.add(map.tiles.join(","));
  }
  expect(layouts.size).toBe(100);
  expect(ruinsWidths.size).toBeGreaterThan(1);
  expect(index("repeat").world).toEqual(index("repeat").world);
});

it("pays the destination tile cost and returns to the same cell after visiting a site", () => {
  const game = gameFor("overworld-round-trip", "never");
  run(game, tp({ x: 3, y: 16 }));
  run(game, travel);
  const position = game.state.location.entities[actor]!.position!;
  expect(game.state.location.id).toBe(overworld.id);
  expect(position).toEqual(game.state.core.world?.sites?.["site.depot"]?.position);
  const direction = DIRECTIONS.find(
    (way) => tileAt(depotContent, game.state.location, step(position, way))?.travelMinutes,
  )!;
  const minutes = tileAt(
    depotContent,
    game.state.location,
    step(position, direction),
  )!.travelMinutes!;
  const before = game.state.core.time;
  run(game, { type: "move", actor, direction });
  expect(game.state.core.time - before).toBe(minutes * TICKS_PER_MINUTE);
  expect([...game.state.location.explored].some((seen) => seen === 1)).toBe(true);

  const cave = game.state.core.world!.sites!["site.cave"]!;
  run(game, tp(cave.position));
  run(game, travel);
  expect(game.state.location.id).toBe(cave.location);
  run(game, travel);
  expect(game.state.location.id).toBe(overworld.id);
  expect(game.state.location.entities[actor]!.position).toEqual(cave.position);
});

it("advances schedules at the destination and limits nighttime scouting", () => {
  const game = gameFor("overnight", "never");
  run(game, goto("location.settlement"));
  const shop = { x: 22, y: 13 };
  expect(doorAt(game.state.location, shop)?.open).toBe(false);
  run(game, tp({ x: 2, y: 8 }));
  run(game, travel);
  const here = game.state.location.entities[actor]!.position!;
  const night = [...game.state.location.explored].reduce(
    (sum, cell) => sum + Number(cell === 1),
    0,
  );
  run(game, { type: "dev.setTime", actor, minute: 11 * 60 });
  expect(game.state.location.entities[actor]!.position).toEqual(here);
  const day = [...game.state.location.explored].reduce((sum, cell) => sum + Number(cell === 1), 0);
  expect(day).toBeGreaterThan(night);
  run(game, travel);
  expect(game.state.location.id).toBe("location.settlement");
  expect(doorAt(game.state.location, shop)?.open).toBe(true);
  expect(
    Object.values(game.state.location.entities).find(({ merchant }) => merchant)?.position,
  ).toEqual({ x: 22, y: 10 });
});

it("reveals the wastes by dialogue and shows known locations in the guide", () => {
  const game = gameFor("site-dialogue", "never");
  run(game, goto("location.settlement"));
  run(game, { type: "dev.setTime", actor, minute: 8 * 60 });
  const npc = Object.values(game.state.location.entities).find(
    ({ talker }) => talker === "dialog.settler",
  )!;
  const next = neighbors(game.state.location, npc.position!).find(
    (point) =>
      tileAt(depotContent, game.state.location, point)?.passable &&
      game.actorAt(point) === undefined,
  )!;
  run(game, tp(next));
  expect(game.state.core.world?.sites?.["site.wastes"]?.known).toBeUndefined();
  run(game, { type: "talk", actor, target: npc.id });
  run(game, { type: "dialogChoose", actor, node: "hello", choice: "directions" });
  expect(game.state.core.world?.sites?.["site.wastes"]?.known).toBe(true);
  run(game, { type: "endInteraction", actor });
  run(game, tp({ x: 2, y: 8 }));
  run(game, travel);
  const { term } = openMap(game);
  expect(term.toText()).toContain("ИЗВЕСТНЫЕ МЕСТА");
  expect(term.toText()).toContain(text.t("location.wastes.name"));
  expect(term.toText()).not.toContain(text.t("site.cave.name"));
});

function openMap(game: Game, cols = 80, rows = 25) {
  const term = new MemoryTerminal(cols, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const see = () => {
    stack.requestRender();
    return term.toText();
  };
  /** The cells with the dots of the route. */
  const dots = () => {
    stack.requestRender();
    return Array.from({ length: cols * rows }, (_, at) => at).filter((at) => {
      const cell = term.cellAt(at % cols, Math.floor(at / cols));
      return cell?.ch === "·" && cell.bg === "selection";
    });
  };
  return { term, stack, see, dots };
}

function atlas(seed: string) {
  const game = gameFor(seed, "never");
  run(game, tp({ x: 3, y: 16 }));
  run(game, travel);
  run(game, { type: "dev.revealSites", actor });
  return game;
}

it("keeps the list of places beside the map, and Tab takes the arrows to it", () => {
  const game = atlas("places-list");
  const { stack, see, dots, term } = openMap(game);
  const { time } = game.state.core;
  expect(see()).toMatchSnapshot("list");
  expect(dots()).toEqual([]);
  stack.handle({ type: "switchPanel" });
  for (let row = 0; row < 3; row += 1) {
    stack.handle({ type: "move", direction: "south" });
  }
  expect(see()).toContain("ПЕЩЕРЫ");
  expect(see()).toMatch(/около \d+ ч пути/u);
  expect(dots().length).toBeGreaterThan(3);
  expect(see()).toMatchSnapshot("cave");
  // Down to the last place: the list scrolls and the map shows the place in brackets.
  for (let row = 0; row < 20; row += 1) {
    stack.handle({ type: "move", direction: "south" });
  }
  expect(see()).toContain("ОБЛОМКИ КОРАБЛЯ");
  expect(term.toText().slice(0, -1)).toContain("(□)");
  // Enter gives the arrows back to the hero and leaves the route, Esc in the list takes it away.
  stack.handle({ type: "confirm" });
  expect(see()).toContain("ОБЛОМКИ КОРАБЛЯ");
  expect(game.state.core.time).toBe(time);
  stack.handle({ type: "switchPanel" });
  stack.handle({ type: "cancel" });
  expect(see()).not.toContain("ОБЛОМКИ КОРАБЛЯ");
  expect(dots()).toEqual([]);
  expect(game.state.core.time).toBe(time);
});

it("draws the route to the place under the mouse and keeps it after a click", () => {
  const { stack, see, dots, term } = openMap(atlas("places-mouse"), 120, 40);
  const y = see()
    .split("\n")
    .findIndex((line) => line.includes("Каменистая пустошь"));
  const cell = { x: term.toText().split("\n")[y]!.indexOf("Каменистая"), y };
  stack.handle({ type: "pointer", kind: "move", cell });
  expect(see()).toContain("КАМЕНИСТАЯ ПУСТОШЬ");
  const route = dots();
  expect(route.length).toBeGreaterThan(3);
  stack.handle({ type: "pointer", kind: "leave" });
  expect(dots()).toEqual([]);
  stack.handle({ type: "pointer", kind: "click", cell });
  stack.handle({ type: "pointer", kind: "leave" });
  expect(dots()).toEqual(route);
  stack.handle({ type: "pointer", kind: "click", cell });
  expect(dots()).toEqual([]);
});

it("finds the quickest way: as cheap as any over the seen land, no matter how it winds", () => {
  const game = atlas("places-way");
  run(game, { type: "dev.reveal", actor });
  const { location, core } = game.state;
  const from = location.entities[actor]!.position!;
  // Every cell relaxed until nothing changes: slow, but surely right.
  const costs = new Map([[from.y * location.width + from.x, 0]]);
  for (let changed = true; changed;) {
    changed = false;
    for (let y = 0; y < location.height; y += 1) {
      for (let x = 0; x < location.width; x += 1) {
        const here = costs.get(y * location.width + x);
        if (here === undefined) {
          continue;
        }
        for (const next of neighbors(location, { x, y })) {
          const tile = tileAt(depotContent, location, next);
          const cost = here + (tile?.travelMinutes ?? 40);
          const at = next.y * location.width + next.x;
          if (tile?.passable && cost < (costs.get(at) ?? Infinity)) {
            costs.set(at, cost);
            changed = true;
          }
        }
      }
    }
  }
  const slow =
    100 + weatherModifier(depotContent, localWeather(depotContent, core, location), "travelExtra");
  for (const { position, id } of Object.values(core.world!.sites!)) {
    const way = quickestWay(game, depotContent, from, position)!;
    const { x, y } = way.route.reduce((point, direction) => step(point, direction), from);
    expect({ x, y }, id).toEqual(position);
    const cost = costs.get(position.y * location.width + position.x)!;
    expect(way.minutes, id).toBe(Math.round((cost * slow) / 100));
  }
});

it("places companions at an encounter and drops the temporary map after departure and save", () => {
  const make = (seed: string) => createDepotGame(seed, { allowDevCommands: true });
  const recording = recordGame(make("encounter-party"));
  const { game } = recording;
  run(game, {
    type: "dev.spawn",
    actor,
    templateId: "creature.companionFighter",
    at: { x: 5, y: 15 },
  });
  const follower = Object.values(game.state.location.entities).find(
    ({ templateId }) => templateId === "creature.companionFighter",
  )!;
  run(game, { type: "dev.party", actor, target: follower.id, join: true });
  run(game, tp({ x: 3, y: 16 }));
  run(game, travel);
  expect(game.state.location.entities[follower.id]?.position).toBeUndefined();
  expect(decodeSave(encodeSave("on the road", game.snapshot()), depotContent).ok).toBe(true);
  const position = game.state.location.entities[actor]!.position!;
  expect(run(game, { type: "dev.encounter", actor })).toContainEqual(
    expect.objectContaining({ type: "overworldEncounter" }),
  );
  const encountered = game.state.location.id;
  expect(game.state.location.entities[follower.id]?.position).toBeDefined();
  expect(game.locations.has(encountered)).toBe(true);
  const saved = decodeSave(encodeSave("during encounter", game.snapshot()), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const resumed = loadGame(saved.value.snapshot, depotContent);
  run(resumed, travel);
  run(game, travel);
  expect(game.snapshot()).toEqual(resumed.snapshot());
  expect(game.state.location.entities[actor]?.position).toEqual(position);
  expect(game.locations.has(encountered)).toBe(false);
  expect(game.state.core.world?.locations[encountered]).toBeUndefined();
  expect(game.snapshot().locations.every(({ id }) => id !== encountered)).toBe(true);
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay).toEqual(recording.replay());
  expect(replayScenario(make, replay!).hash).toBe(stateHash(game.state));
});

it("rolls a terrain encounter after a normal walk and keeps the elapsed time on return", () => {
  const game = gameFor("road-encounter", "always");
  run(game, goto(overworld.id));
  const here = game.state.location.entities[actor]!.position!;
  const candidates = DIRECTIONS.map((direction) => ({ direction, to: step(here, direction) }));
  const next = candidates.find(
    ({ to }) => !!tileAt(depotContent, game.state.location, to)?.travelMinutes,
  )!;
  const ticks =
    tileAt(depotContent, game.state.location, next.to)!.travelMinutes! * TICKS_PER_MINUTE;
  expect(run(game, { type: "move", actor, direction: next.direction })).toContainEqual(
    expect.objectContaining({ type: "overworldEncounter" }),
  );
  expect(game.state.core.time).toBe(ticks);
  run(game, travel);
  expect(game.state.location.entities[actor]?.position).toEqual(next.to);
});

it("meets sleepers by a fire only at night, and only where the profile allows a camp", () => {
  const game = createDepotGame("camps", { allowDevCommands: true });
  run(game, goto(overworld.id));
  const map = structuredClone(game.state.location) as Parameters<typeof encounterLocation>[1];
  const at = { x: 0, y: 0 };
  const guests = (kind: "road" | "ruins", period: "night" | "day") => {
    map.tiles[0] = overworld.landscape[kind];
    return Array.from({ length: 60 }, (_, index) => {
      const place = encounterLocation(overworld, map, at, period, index, "camps", true)!;
      if (place.source.kind !== "map") {
        throw new Error("Expected an authored map.");
      }
      const { actors, features } = place.source.map;
      const [guest] = actors!;
      const { fire } = overworld.encounters[kind].camp;
      expect(features.some(({ tile }) => tile === fire)).toBe(guest!.activity === "sleep");
      return guest!;
    });
  };
  const asleep = guests("road", "night").filter(({ activity }) => activity === "sleep");
  expect(asleep.length).toBeGreaterThan(15);
  expect(asleep.length).toBeLessThan(45);
  expect(new Set(asleep.map(({ templateId }) => templateId))).toEqual(
    new Set(["creature.traveler"]),
  );
  expect(guests("road", "day").some(({ activity }) => activity)).toBe(false);
  expect(
    guests("ruins", "night").some(
      ({ activity, templateId }) => activity === "sleep" && templateId === "creature.bandit",
    ),
  ).toBe(true);
});

it("loads versions 25 and 26 and adds the seeded world map to an older depot without changing its terrain", () => {
  expect(decodeSave(v25, depotContent).ok).toBe(true);
  const decoded = decodeSave(v26, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, depotContent);
  expect(game.state.location.id).toBe(overworld.id);
  expect(decodeSave(encodeSave(decoded.value.name, game.snapshot()), depotContent).ok).toBe(true);

  const snapshot = createDepotGame("old-depot").snapshot();
  const world = snapshot.core.world!;
  delete world.overworld;
  delete world.sites;
  delete world.history;
  delete world.locations[overworld.id];
  delete world.locations["location.roadsideRuins"];
  for (const [id, entry] of Object.entries(world.locations)) {
    world.locations[id] = {
      ...entry,
      exits: entry.exits.filter(({ kind }) => kind !== "overworld"),
    };
  }
  const oldMap = snapshot.locations[0]!;
  oldMap.exits = Object.fromEntries(
    Object.entries(oldMap.exits ?? {}).filter(([, exit]) => exit.kind !== "overworld"),
  );
  const original = oldMap.tiles;
  const old = encodeSave("old depot", snapshot).replace(
    `"saveVersion":${SAVE_VERSION}`,
    '"saveVersion":25',
  );
  const migrated = decodeSave(old, depotContent);
  if (!migrated.ok) {
    throw new Error(migrated.reason);
  }
  const upgraded = upgradeDepotSave(migrated.value.snapshot);
  expect(upgraded.core.world?.overworld).toBe(overworld.id);
  expect(upgraded.locations[0]?.tiles).toEqual(original);
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
  const restored = loadGame(upgraded, depotContent, { allowDevCommands: true });
  run(restored, tp({ x: 3, y: 16 }));
  run(restored, travel);
  expect(restored.state.location.id).toBe(overworld.id);
});
