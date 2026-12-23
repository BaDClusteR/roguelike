import { expect, it, vi } from "vitest";
import { resolveBump } from "./commands/resolve-bump";
import type { Direction } from "./core/geometry";
import { chebyshevDistance, DIRECTIONS } from "./core/geometry";
import { cellIndex } from "./core/grid";
import { createRngState, Rng } from "./core/rng";
import type { GameEvent } from "./events/event";
import type { Game } from "./game";
import { attitude } from "./rules/relations";
import { combatContent, encounter, withPlayerHealth } from "./testing/encounter";
import { stateHash } from "./testing/scenario";

const wait = { type: "wait", actor: 1 } as const;

function events(game: Game, command: Parameters<Game["execute"]>[0] = wait): readonly GameEvent[] {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function position(game: Game, id: number) {
  const point = game.state.location.entities[id]?.position;
  if (!point) {
    throw new Error(`Missing test actor ${id}.`);
  }
  return point;
}

function attacks(batch: readonly GameEvent[], actor: number): boolean {
  return batch.some(
    (event) =>
      event.actor === actor && (event.type === "damageTaken" || event.type === "attackMissed"),
  );
}

it("follows a visible enemy, remembers it and attacks at melee range", () => {
  const stop = vi.fn();
  const start = vi.fn<(label: string) => () => void>(() => stop);
  const game = encounter(["@..H......"], { profiler: { start } });
  const first = events(game);
  expect(first).toContainEqual({
    type: "actorMoved",
    actor: 2,
    at: 0,
    from: { x: 3, y: 0 },
    to: { x: 2, y: 0 },
    walked: true,
  });
  expect(game.state.location.entities[2]?.brain?.memory).toEqual({
    targetId: 1,
    lastSeenAt: { x: 0, y: 0 },
  });
  expect(attacks(events(game), 2)).toBe(false);
  expect(attacks(events(game), 2)).toBe(true);
  expect(start.mock.calls.filter(([label]) => label === "game.ai")).toHaveLength(3);
});

it("switches from pursuit to the last-seen cell when the hero moves behind cover", () => {
  const game = encounter([
    "###########",
    "#.@..#....#",
    "#....#....#",
    "#....#....#",
    "#.........#",
    "#..##.....#",
    "#.......H.#",
    "###########",
  ]);
  expect(game.isVisible(position(game, 2))).toBe(true);
  events(game);
  const remembered = { x: 2, y: 1 };
  expect(game.state.location.entities[2]?.brain?.memory.lastSeenAt).toEqual(remembered);
  const distance = chebyshevDistance(position(game, 2), remembered);
  events(game, { type: "move", actor: 1, direction: "east" });

  expect(position(game, 1)).toEqual({ x: 3, y: 1 });
  expect(game.state.location.entities[2]?.brain?.memory.lastSeenAt).toEqual(remembered);
  expect(chebyshevDistance(position(game, 2), remembered)).toBeLessThan(distance);
});

it("investigates the stored last-seen tile after occlusion and clears it once searched", () => {
  const game = encounter(
    ["#########", "#@#.....#", "#.#.....#", "#.#.H...#", "#.#####.#", "#.......#", "#########"],
    {
      edit(start) {
        const hunter = start.location.entities[2];
        if (hunter) {
          hunter.brain = {
            profileId: "brain.hunter",
            memory: { targetId: 1, lastSeenAt: { x: 6, y: 3 } },
          };
        }
      },
    },
  );
  expect(game.isVisible(position(game, 2))).toBe(false);
  events(game);
  expect(chebyshevDistance(position(game, 2), { x: 6, y: 3 })).toBe(1);
  expect(game.state.location.entities[2]?.brain?.memory.lastSeenAt).toEqual({ x: 6, y: 3 });
  events(game);
  expect(position(game, 2)).toEqual({ x: 6, y: 3 });
  events(game);
  expect(game.state.location.entities[2]?.brain?.memory).toEqual({});
});

it.each([
  { creature: "R", hp: 2, flees: true },
  { creature: "R", hp: 3, flees: false },
  { creature: "H", hp: 2, flees: false },
])("chooses fleeing by its profile and health ($creature at $hp)", ({ creature, hp, flees }) => {
  const game = encounter([`@${creature}.......`], {
    edit(start) {
      const actor = start.location.entities[2];
      if (actor) {
        actor.health = { hp };
      }
    },
  });
  const batch = events(game);
  expect(batch.some((event) => event.type === "actorFled" && event.actor === 2)).toBe(flees);
  expect(chebyshevDistance(position(game, 1), position(game, 2)) > 1).toBe(flees);
  expect(attacks(batch, 2)).toBe(!flees);
  expect(game.state.core.log.some((entry) => entry.key === "log.actorFled")).toBe(flees);
});

it("wanders without attacking when neutral and turns local allies against a deliberate attacker", () => {
  const neutral = encounter(["@TT...V"]);
  expect(attacks(events(neutral), 2)).toBe(false);
  expect(neutral.state.location.entities[2]?.hostileTo).toBeUndefined();

  const game = encounter(["@TT...V"]);
  const bump = () => resolveBump(game.state, combatContent, game.actorAt, 1, "east");
  expect(bump()).toEqual({ type: "move", actor: 1, direction: "east" });
  expect(game.execute(bump())).toEqual({ ok: false, reason: "command.occupied" });
  events(game, { type: "attack", actor: 1, target: 2 });
  expect(game.state.location.entities[2]?.hostileTo).toEqual([1]);
  expect(game.state.location.entities[3]?.hostileTo).toEqual([1]);
  expect(game.state.location.entities[4]?.hostileTo).toBeUndefined();
  expect(bump()).toEqual({ type: "attack", actor: 1, target: 2 });
  const { entities } = game.state.location;
  if (!entities[2] || !entities[3]) {
    throw new Error("Missing survivors.");
  }
  expect(attitude(combatContent, entities[2], entities[3])).toBe("friendly");
});

it("lets the hero outpace a slow creature and lets a fast one catch up", () => {
  const slow = encounter(["S..@................"]);
  const fast = encounter(["F..@................"]);
  const command = { type: "move", actor: 1, direction: "east" } as const;
  const nearby = [];
  for (let turn = 0; turn < 6; turn += 1) {
    events(slow, command);
    nearby.push(...events(fast, command));
  }
  expect(chebyshevDistance(position(slow, 1), position(slow, 2))).toBeGreaterThan(3);
  expect(chebyshevDistance(position(fast, 1), position(fast, 2))).toBe(1);
  expect(attacks(nearby, 2)).toBe(true);
});

it("rejects a remote attack without time passing and frees the cell when an opponent dies", () => {
  const game = encounter(["@.H..."], {
    edit(start) {
      const target = start.location.entities[2];
      if (target) {
        target.health = { hp: 1 };
      }
    },
  });
  const attack = { type: "attack", actor: 1, target: 2 } as const;
  const before = structuredClone(game.state);
  expect(game.execute(attack)).toEqual({ ok: false, reason: "command.outOfReach" });
  expect(game.state).toEqual(before);
  events(game, { type: "move", actor: 1, direction: "east" });
  const occupied = position(game, 2);
  let last: readonly GameEvent[] = [];
  for (let i = 0; i < 10 && game.state.location.entities[2]; i += 1) {
    last = events(game, attack);
  }
  expect(last.map(({ type }) => type)).toEqual(["damageTaken", "actorDied"]);
  expect(game.state.location.entities[2]).toBeUndefined();
  expect(game.actorAt(occupied)).toBeUndefined();
  expect(events(game).map(({ actor }) => actor)).toEqual([1]);
});

it("ends the round as soon as the hero dies and rejects all later turns", () => {
  const game = encounter(["@HH"], { content: withPlayerHealth(1) });
  let last: readonly GameEvent[] = [];
  for (let i = 0; i < 10 && game.state.location.entities[1]; i += 1) {
    last = events(game);
  }
  expect(last.slice(-3).map(({ type }) => type)).toEqual([
    "damageTaken",
    "actorDied",
    "playerDied",
  ]);
  expect(game.state.core.time).toBe(last.at(-1)?.at);
  expect(game.state.location.entities[1]).toBeUndefined();
  expect(game.actorAt({ x: 0, y: 0 })).toBeUndefined();
  expect(game.state.core.log.at(-1)?.key).toBe("log.playerDied");
  const state = structuredClone(game.state);
  expect(game.execute(wait)).toEqual({ ok: false, reason: "command.playerDead" });
  expect(game.state).toEqual(state);
});

it("keeps combat outside hero vision out of the journal", () => {
  const game = encounter(["@#HV..."]);
  expect(game.isVisible(position(game, 2))).toBe(false);
  expect(attacks(events(game), 2)).toBe(true);
  expect(game.state.core.log.map(({ key }) => key)).toEqual(["log.locationEntered"]);
});

function walk(game: Game, direction: Direction, content = combatContent): readonly GameEvent[] {
  const result = game.execute(resolveBump(game.state, content, game.actorAt, 1, direction));
  return result.ok ? result.events : events(game);
}

const arena = [
  "#############################",
  "#@..H...T.....H...T.....H...#",
  "#...........................#",
  "#....#......#.....#.........#",
  "#.......T....R.......S...F..#",
  "#...........................#",
  "#...H....T....T..T...T.T....#",
  "#...........................#",
  "#....#...#...........#......#",
  "#.....H....T...T..H...T.....#",
  "#############################",
] as const;

it("replays AI choices, fight results and the state hash deterministically", () => {
  const map = ["@H..T....R........"];
  const content = withPlayerHealth(1000);
  const second = encounter(map, { seed: "ai-replay", content });
  const first = encounter(map, { seed: "ai-replay", content });
  const driver = new Rng(createRngState("ai-replay-input"));
  const directions: Direction[] = [
    "east",
    "east",
    "east",
    ...Array.from({ length: 280 }, () => driver.pick(DIRECTIONS)),
  ];
  const original = directions.flatMap((direction) => walk(first, direction, content));
  expect(directions.flatMap((direction) => walk(second, direction, content))).toEqual(original);
  expect(original.some((event) => event.type === "damageTaken")).toBe(true);
  expect(original.some((event) => event.type === "actorMoved" && event.actor !== 1)).toBe(true);
  expect(stateHash(first.state)).toBe(stateHash(second.state));
  expect(first.state).toEqual(second.state);
});

it(
  "maintains clock, occupancy, health and clone invariants for 5,000 turns with 20 NPCs",
  { tags: "slow" },
  () => {
    const content = withPlayerHealth(100_000);
    const game = encounter(arena, { seed: "long-walk", content });
    expect(Object.keys(game.state.location.entities)).toHaveLength(21);
    const driver = new Rng(createRngState("long-walk-input"));
    for (let turn = 0; turn < 5_000; turn += 1) {
      const at = game.state.core.time;
      walk(game, driver.pick(DIRECTIONS), content);
      if (game.state.core.time <= at) {
        throw new Error(`Clock stalled after turn ${turn}.`);
      }
      const seen = new Set<number>();
      for (const { id, position, health, templateId } of Object.values(
        game.state.location.entities,
      )) {
        if (
          !position ||
          !health ||
          health.hp < 1 ||
          !templateId ||
          health.hp > (content.creatures[templateId]?.maxHp ?? 0)
        ) {
          throw new Error(`Invalid surviving actor ${id} on turn ${turn}.`);
        }
        const cell = cellIndex(position, game.state.location.width);
        if (seen.has(cell) || game.actorAt(position) !== id) {
          throw new Error(`Actor ${id} overlaps another actor on turn ${turn}.`);
        }
        seen.add(cell);
      }
    }
    expect(game.state.core.time).toBe(500_000);
    expect(structuredClone(game.state)).toEqual(game.state);
  },
);

it("bites back once cornered in its flight instead of cowering in front of the hero", () => {
  const game = encounter(["#R@......"], {
    edit(start) {
      const actor = start.location.entities[2];
      if (actor) {
        actor.combat = { morale: "flee" };
      }
    },
  });
  expect(attacks(events(game), 2)).toBe(true);
});
