import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { depotWorld } from "../content/world";
import { parseReplay, recordGame } from "../dev/replay";
import type { Command } from "../sim/commands/command";
import { cellIndex, neighbors } from "../sim/core/grid";
import { itemsOnFloor } from "../sim/rules/items";
import { doorAt, tileAt } from "../sim/rules/terrain";
import { playReplay } from "../sim/replay";
import { prepareLocation } from "../sim/world/generate-location";
import { createDepotGame } from "./new-game";

const hero = { actor: 1 } as const;
const cave = (level: number) => `location.cave.${level}`;
const factory = (seed: string) => createDepotGame(seed, { allowDevCommands: true });

it.each([cave(1), "location.lab.1"])(
  "generates connected %s with repeatable variation on 200 seeds",
  { tags: "slow" },
  (id) => {
    const definition = depotWorld.find((entry) => entry.id === id)!;
    const variants = new Set<string>();
    for (let seed = 0; seed < 200; seed += 1) {
      const generate = () => prepareLocation(definition, depotContent, String(seed), 0, 100);
      const { location } = generate();
      expect(generate().location).toEqual(location);
      const { width, tiles } = location;
      const seen = new Set([cellIndex(definition.entry, width)]);
      const queue = [definition.entry];
      for (const point of queue) {
        for (const next of neighbors(location, point)) {
          const index = cellIndex(next, width);
          if (!seen.has(index) && tileAt(depotContent, location, next)?.passable) {
            seen.add(index);
            queue.push(next);
          }
        }
      }
      expect(seen.size).toBe(tiles.filter((tile) => depotContent.tiles[tile]?.passable).length);
      expect(Object.values(location.exits ?? {})).toHaveLength(definition.exits.length);
      for (const { position } of definition.exits) {
        expect(seen.has(cellIndex(position, width))).toBe(true);
      }
      if (definition.source.kind === "rooms") {
        expect(Object.keys(location.doors ?? {}).length).toBeGreaterThan(0);
      }
      variants.add(tiles.join(","));
    }
    expect(variants.size).toBe(200);
  },
);

it("keeps the layout and population independent of gameplay RNG and changes the map on regen", () => {
  const fresh = factory("independent");
  const aged = factory("independent");
  expect(aged.execute({ ...hero, type: "dev.setInvulnerable", enabled: true }).ok).toBe(true);
  expect(aged.execute({ ...hero, type: "dev.advanceTime", ticks: 1200 }).ok).toBe(true);
  expect(fresh.state.core.rng).not.toEqual(aged.state.core.rng);
  for (const game of [fresh, aged]) {
    const rng = [...game.state.core.rng];
    expect(game.locations.has(cave(1))).toBe(false);
    expect(game.execute({ ...hero, type: "dev.goto", location: cave(1) }).ok).toBe(true);
    expect(game.state.core.rng).toEqual(rng);
  }
  expect(aged.state.location.tiles).toEqual(fresh.state.location.tiles);
  const positions = (game: typeof fresh) =>
    Object.values(game.state.location.entities).map(({ templateId, position }) => ({
      templateId,
      position,
    }));
  expect(positions(aged)).toEqual(positions(fresh));
  const original = fresh.state.location;
  expect(fresh.execute({ ...hero, type: "dev.regen" }).ok).toBe(true);
  expect(fresh.state.location.tiles).not.toEqual(original.tiles);
  expect(fresh.state.core.world?.locations[cave(1)]?.revision).toBe(1);
  expect(fresh.state.location.entities[1]?.progression?.xp).toBe(25);
});

it("replays three cave floors and keeps dropped items, dead residents and open doors on return", () => {
  const recording = recordGame(factory("world-replay"));
  const { game } = recording;
  const run = (command: Command) =>
    expect(game.execute(command), JSON.stringify(command)).toMatchObject({ ok: true });
  run({ ...hero, type: "dev.setInvulnerable", enabled: true });
  run({ ...hero, type: "dev.goto", location: "location.settlement" });
  const door = { x: 17, y: 10 };
  run({ ...hero, type: "dev.teleport", to: { x: 16, y: 10 } });
  run({ ...hero, type: "openDoor", target: door });
  run({ ...hero, type: "dev.goto", location: cave(1) });
  function descend() {
    const down = Object.values(game.state.location.exits ?? {}).find(({ kind }) => kind === "down");
    run({ ...hero, type: "dev.teleport", to: down!.position });
    run({ ...hero, type: "travel" });
  }
  descend();
  expect(game.state.location.id).toBe(cave(2));
  run({ ...hero, type: "dev.killGroup", scope: "all" });
  run({ ...hero, type: "dev.give", templateId: "item.knife", count: 1 });
  const player = game.state.location.entities[1]!;
  const drop = player.position!;
  const knife = player.inventory?.items.find(({ templateId }) => templateId === "item.knife");
  run({ ...hero, type: "drop", item: knife!.id });
  descend();
  expect(game.state.location.id).toBe(cave(3));
  run({ ...hero, type: "travel" });
  expect(game.state.location.id).toBe(cave(2));
  expect(itemsOnFloor(game.state.location, drop)).toContainEqual(knife);
  expect(Object.keys(game.state.location.corpses ?? {})).toHaveLength(4);
  expect(Object.values(game.state.location.entities).filter(({ actor }) => actor)).toHaveLength(1);
  expect(game.state.location.entities[1]?.progression?.xp).toBe(105);
  run({ ...hero, type: "dev.goto", location: "location.settlement" });
  expect(doorAt(game.state.location, door)?.open).toBe(true);
  run({ ...hero, type: "dev.goto", location: "location.lab.1" });
  run({ ...hero, type: "dev.regen" });
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay).toBeDefined();
  const restored = factory(replay!.seed);
  playReplay(restored, replay!);
  expect(restored.state).toEqual(game.state);
  for (const { id } of depotWorld) {
    expect(restored.locations.get(id)).toEqual(game.locations.get(id));
  }
});

it(
  "keeps one player and globally distinct identities over a long transition sequence",
  { tags: "slow" },
  () => {
    const game = factory("long-world");
    for (let step = 0; step < 200; step += 1) {
      const { id, source } = depotWorld[step % depotWorld.length]!;
      expect(game.execute({ ...hero, type: "dev.goto", location: id }).ok).toBe(true);
      if (source.kind !== "map" && step % 3 === 0) {
        expect(game.execute({ ...hero, type: "dev.regen" }).ok).toBe(true);
      }
      const identities: number[] = [];
      let players = 0;
      for (const { id: locationId } of depotWorld) {
        const location = game.locations.get(locationId);
        if (location) {
          expect(game.locations.isDirty(locationId)).toBe(true);
          players += Number(location.entities[1] !== undefined);
          for (const entity of Object.values(location.entities)) {
            identities.push(
              entity.id,
              ...(entity.inventory?.items.map(({ id: itemId }) => itemId) ?? []),
            );
          }
          identities.push(...Object.keys(location.corpses ?? {}).map(Number));
        }
      }
      expect(players).toBe(1);
      expect(new Set(identities).size).toBe(identities.length);
      expect(game.state.location.id).toBe(id);
    }
  },
);
