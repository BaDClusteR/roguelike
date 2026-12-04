import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { observeEnemies } from "../sim/ai/decide";
import { groupDuty, PERSONAL_THREAT_TICKS } from "../sim/ai/groups";
import { retaliate } from "../sim/commands/hostility";
import { TICKS_PER_SECOND } from "../sim/core/time";
import type { ContentRegistry } from "../sim/templates";
import { chebyshevDistance } from "../sim/core/geometry";
import { createGame, loadGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import type { Actor, GameView } from "../sim/state/state";
import { asciiStart } from "../sim/testing/scenario";

const courier = { player: true, creature: "creature.courier", tile: 0 } as const;
const guardian = { id: "patrol", rank: 1, postRadius: 1, protects: true } as const;
const officer = { id: "patrol", rank: 2, postRadius: 0 } as const;

it("protects a hostile patrol's senior member, protects itself under attack and falls back to a peer", () => {
  const start = asciiStart(["@..........", ".a..g.....b", "...m..p....", "..........."], {
    "@": courier,
    ".": { tile: 0 },
    a: { tile: 0, creature: "creature.settler" },
    b: { tile: 0, creature: "creature.settler" },
    g: { tile: 0, creature: "creature.bandit" },
    m: { tile: 0, creature: "creature.bandit" },
    p: { tile: 0, creature: "creature.bandit" },
  });
  for (const [key, npcGroup] of [
    [3, guardian],
    [5, officer],
    [6, guardian],
  ] as const) {
    start.location.entities[key] = { ...start.location.entities[key]!, npcGroup };
  }
  const game = createGame({ content: depotContent, start, seed: "npc-protection" });
  const snapshot = game.snapshot();
  const state: GameView = { core: snapshot.core, location: snapshot.locations[0]! };
  const [closer, guard, far, senior, peer] = [2, 3, 4, 5, 6].map(
    (id) => state.location.entities[id] as Actor,
  ) as [Actor, Actor, Actor, Actor, Actor];
  const aimFar = (target: number) => {
    far.combat = { aim: { target, stacks: 1 } };
  };
  const target = () =>
    observeEnemies(
      depotContent,
      state,
      guard,
      () => true,
      undefined,
      undefined,
      groupDuty(depotContent, state, guard)?.priority,
    ).target?.id;

  expect(groupDuty(depotContent, state, guard)?.defended?.id).toBe(senior.id);
  aimFar(senior.id);
  expect(target()).toBe(far.id);
  closer.combat = { aim: { target: guard.id, stacks: 1 } };
  expect(target()).toBe(closer.id);
  delete closer.combat;
  retaliate(state, depotContent, closer, guard);
  expect(target()).toBe(closer.id);
  state.core.time += PERSONAL_THREAT_TICKS;
  expect(target()).toBe(far.id);
  delete state.location.entities[senior.id];
  aimFar(peer.id);
  expect(groupDuty(depotContent, state, guard)?.defended?.id).toBe(peer.id);
  expect(target()).toBe(far.id);
  delete state.location.entities[peer.id];
  expect(groupDuty(depotContent, state, guard)?.defended).toBeUndefined();
  expect(target()).toBe(closer.id);
});

it.each([true, false])(
  "retreats from a monster and returns to the counter (escort present: %s)",
  (withGuard) => {
    const start = asciiStart(
      [
        "@...........",
        "............",
        "............",
        "......r.....",
        "......t.....",
        withGuard ? "........g..." : "............",
        "............",
      ],
      {
        "@": courier,
        ".": { tile: 0 },
        r: { tile: 0, creature: "creature.rat" },
        t: { tile: 0, creature: "creature.merchant" },
        g: { tile: 0, creature: "creature.settlementGuard" },
      },
    );
    for (const id of [2, 4]) {
      const actor = start.location.entities[id]?.actor;
      if (actor) {
        actor.nextActAt = 1000;
      }
    }
    const game = createGame({
      content: depotContent,
      start,
      seed: "escort-cover",
      allowDevCommands: true,
    });
    const merchant = () => game.state.location.entities[3]!;
    const guard = game.state.location.entities[4]?.position;
    const monster = game.state.location.entities[2]!.position!;
    const counter = { ...merchant().position! };
    expect(game.execute({ type: "wait", actor: 1 }).ok).toBe(true);
    if (guard) {
      expect(chebyshevDistance(merchant().position!, guard)).toBeLessThan(
        chebyshevDistance(counter, guard),
      );
    }
    expect(chebyshevDistance(merchant().position!, monster)).toBeGreaterThan(
      chebyshevDistance(counter, monster),
    );
    expect(merchant().brain?.memory.post).toEqual(counter);
    expect(game.execute({ type: "dev.killGroup", actor: 1, scope: "hostile" }).ok).toBe(true);
    expect(game.execute({ type: "dev.advanceTime", actor: 1, ticks: 500 }).ok).toBe(true);
    expect(merchant().position).toEqual(counter);
  },
);

it("returns a displaced guard to the vicinity of its saved post and keeps separate group IDs", () => {
  const start = asciiStart(["@....g......", "............", "............"], {
    "@": courier,
    ".": { tile: 0 },
    g: { tile: 0, creature: "creature.scrapGuard" },
  });
  start.location.entities[2] = { ...start.location.entities[2]!, npcGroup: guardian };
  const game = createGame({ content: depotContent, start, seed: "guard-post" });
  const saved = game.snapshot();
  const guard = saved.locations[0]!.entities[2]!;
  const post = { ...guard.position! };
  guard.position = { x: 10, y: 2 };
  const decoded = decodeSave(encodeSave("patrol post", saved), depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const restored = loadGame(decoded.value.snapshot, depotContent, { allowDevCommands: true });
  expect(restored.execute({ type: "dev.advanceTime", actor: 1, ticks: 1000 }).ok).toBe(true);
  const arrived = restored.state.location.entities[2]!;
  expect(chebyshevDistance(arrived.position!, post)).toBeLessThanOrEqual(guardian.postRadius);
  expect(arrived.brain?.memory.post).toEqual(post);
  expect(arrived.npcGroup?.id).toBe("patrol");
});

it("resumes a scheduled task after the fright from a shot wears off", () => {
  const start = asciiStart(["@...........", ".....s......", "............"], {
    "@": courier,
    ".": { tile: 0 },
    s: { tile: 0, creature: "creature.lodger" },
  });
  const post = { x: 5, y: 1 };
  const map = { ...start.location, zones: { post: { ...post, width: 1, height: 1 } } };
  map.entities[2] = {
    ...map.entities[2]!,
    schedule: "schedule.testPost",
    brain: {
      profileId: "brain.townsfolk",
      memory: {
        noise: {
          position: { x: 6, y: 1 },
          at: 0,
          kind: "shot",
          reaction: "flee",
          loudness: 20,
          repeats: 1,
        },
      },
    },
  };
  const content: ContentRegistry = {
    ...depotContent,
    schedules: {
      ...depotContent.schedules,
      "schedule.testPost": [{ from: 0, to: 1439, activity: "work", place: { zone: "post" } }],
    },
  };
  const game = createGame({
    content,
    start: { ...start, location: map },
    seed: "work-after-alarm",
    allowDevCommands: true,
  });
  expect(game.execute({ type: "wait", actor: 1 }).ok).toBe(true);
  expect(game.state.location.entities[2]?.position).not.toEqual(post);
  expect(game.execute({ type: "dev.advanceTime", actor: 1, ticks: 25 * TICKS_PER_SECOND }).ok).toBe(
    true,
  );
  expect(game.state.location.entities[2]?.position).toEqual(post);
});

it.each([true, false])("pursues the last seen enemy position when healthy: %s", (healthy) => {
  const start = asciiStart(["@.......", "........", ".g..#..r", "........"], {
    "@": courier,
    ".": { tile: 0 },
    "#": { tile: 1 },
    g: { tile: 0, creature: "creature.settlementGuard" },
    r: { tile: 0, creature: "creature.rat" },
  });
  const guard = start.location.entities[2]!;
  const lastSeenAt = { x: 3, y: 2 };
  guard.brain = { profileId: "brain.tradeGuard", memory: { targetId: 3, lastSeenAt } };
  if (!healthy) {
    guard.health = { hp: 1 };
  }
  start.location.entities[3]!.actor!.nextActAt = 1000;
  const game = createGame({ content: depotContent, start, seed: "pursuit-memory" });
  const result = game.execute({ type: "wait", actor: 1 });
  expect(result.ok).toBe(true);
  const after = game.state.location.entities[2]?.position;
  expect(after).toBeDefined();
  expect(chebyshevDistance(after!, lastSeenAt) < 2).toBe(healthy);
});
