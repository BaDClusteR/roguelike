import type { EntityId, LocationId, TemplateId } from "../core/ids";
import { cellPoint } from "../core/grid";
import { hashString } from "../core/hash";
import type { Command } from "../commands/command";
import type { CreateGameOptions, Game } from "../game";
import { createGame } from "../game";
import type { GameStart } from "../state/create-state";
import type { Entity } from "../state/state";
import type { ContentRegistry } from "../templates";

export const testContent: ContentRegistry = {
  tiles: [
    { id: "tile.floor", passable: true, transparent: true },
    { id: "tile.wall", passable: false, transparent: false },
    { id: "tile.rubble", passable: false, transparent: true },
  ],
  creatures: {
    "creature.player": { id: "creature.player", speed: 100, sightRadius: 4 },
    "creature.normal": { id: "creature.normal", speed: 100 },
    "creature.fast": { id: "creature.fast", speed: 150 },
    "creature.slow": { id: "creature.slow", speed: 50 },
  },
};

interface LegendCell {
  readonly tile: number;
  readonly creature?: TemplateId;
  readonly player?: boolean;
}

export type Legend = Readonly<Partial<Record<string, LegendCell>>>;

export const testLegend: Legend = {
  ".": { tile: 0 },
  "#": { tile: 1 },
  "+": { tile: 2 },
  "@": { tile: 0, creature: "creature.player", player: true },
  N: { tile: 0, creature: "creature.normal" },
  F: { tile: 0, creature: "creature.fast" },
  S: { tile: 0, creature: "creature.slow" },
};

export function asciiStart(
  map: readonly string[],
  legend: Legend = testLegend,
  id: LocationId = "test",
): GameStart {
  const width = map[0]?.length ?? 0;
  const height = map.length;
  if (width === 0 || map.some((row) => row.length !== width)) {
    throw new Error("Expected a nonempty rectangular ASCII map.");
  }

  const entities: Record<EntityId, Entity> = {};
  const tiles = new Uint16Array(width * height);
  let playerFound = false;
  let nextId = 2;
  const cells = map.join("");

  for (let index = 0; index < cells.length; index += 1) {
    const glyph = cells.charAt(index);
    const cell = legend[glyph];
    if (!cell || !Number.isInteger(cell.tile) || cell.tile < 0 || cell.tile > 0xffff) {
      throw new Error(`Invalid ASCII map legend entry for ${JSON.stringify(glyph)}.`);
    }
    tiles[index] = cell.tile;

    if (cell.player) {
      if (playerFound || !cell.creature) {
        throw new Error("Expected exactly one player creature on the ASCII map.");
      }
      playerFound = true;
    }
    if (cell.creature) {
      const entityId = cell.player ? 1 : nextId++;
      entities[entityId] = {
        id: entityId,
        templateId: cell.creature,
        position: cellPoint(index, width),
        actor: { nextActAt: 0 },
      };
    }
  }

  if (!playerFound) {
    throw new Error("Expected a player on the ASCII map.");
  }
  return {
    playerId: 1,
    location: { id, width, height, tiles, explored: new Uint8Array(tiles.length), entities },
  };
}

export function scenario(
  map: readonly string[],
  options: Partial<Omit<CreateGameOptions, "start">> = {},
): Game {
  return createGame({ content: testContent, seed: "scenario", ...options, start: asciiStart(map) });
}

export function stateHash(state: Game["state"]): string {
  const serialized = JSON.stringify(state, (_key, value: unknown) => {
    if (value instanceof Uint8Array || value instanceof Uint16Array) {
      return Array.from(value);
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, record[key]]),
      );
    }
    return value;
  });
  return hashString(serialized).toString(16).padStart(8, "0");
}

export function runScenario(game: Game, commands: readonly Command[]) {
  const results = commands.map((command) => game.execute(command));
  return { results, hash: stateHash(game.state) };
}
