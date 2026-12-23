import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { basementTags } from "../content/objects";
import { createDepotGame } from "./new-game";
import { areHostile } from "../sim/rules/relations";
import { lightTiles } from "../content/lighting";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { habitFlag } from "../sim/rules/habits";
import { SMOKE_DURATION } from "../sim/rules/smoke";
import { seesCombatTarget } from "../sim/rules/vision";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v22.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const legend = {
  "@": { player: true, creature: "creature.courier", tile: 0 },
  ".": { tile: 0 },
  "#": { tile: 1 },
  g: { creature: "creature.settlementGuard", tile: 0 },
  c: { creature: "creature.cat", tile: 0 },
  m: { creature: "creature.mutant", tile: 0 },
  G: { creature: "creature.labGuard", tile: 0 },
  r: { creature: "creature.rat", tile: 0 },
  s: { creature: "creature.banditShooter", tile: 0 },
  L: { tile: lightTiles.lamp },
} as const;

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

it("uses the actual landing cell to draw a guard away once and keeps the decision through a save and replay", () => {
  function create(seed: string) {
    const start = asciiStart(["@...........g......"], legend);
    start.location.entities[1]!.inventory = {
      items: [{ id: 20, templateId: "item.noisemaker", count: 2 }],
    };
    return createGame({ start, content: depotContent, seed, allowDevCommands: true });
  }
  const game = create("noisemaker");
  const first = { type: "throw", actor: 1, item: 20, target: { x: 4, y: 0 } } as const;
  const second = { ...first, target: { x: 8, y: 0 } } as const;
  const heard = run(game, first);
  expect(heard).toContainEqual(
    expect.objectContaining({ type: "noiseEmitted", kind: "decoy", position: first.target }),
  );
  expect(heard).toContainEqual(expect.objectContaining({ type: "noiseAnswered" }));
  const afterThrow = game.snapshot();
  const veryFirst = game.state.location.entities[2]?.brain?.memory.noise?.position;
  expect(veryFirst).toEqual(first.target);
  expect(game.state.location.entities[2]?.position?.x).toBeLessThan(12);
  const duplicate = run(game, second);
  expect(duplicate.some(({ type }) => type === "noiseAnswered")).toBe(false);
  expect(game.state.location.entities[2]?.brain?.memory.noise?.position).toEqual(veryFirst);
  const saved = decodeSave(encodeSave("noisemaker", afterThrow), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const restored = loadGame(saved.value.snapshot, depotContent, { allowDevCommands: true });
  run(restored, second);
  expect(stateHash(restored.state)).toBe(stateHash(game.state));
  expect(
    replayScenario(create, { version: 1, seed: "noisemaker", commands: [first, second] }).hash,
  ).toBe(stateHash(game.state));
});

const hero = { actor: 1 } as const;
const wait = { ...hero, type: "wait" } as const;
const text = createTranslator("ru", ruMessages, ruLexicon);

function world(game: Game) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  return { term, stack };
}

it("keeps a solitary rat out of melee, attacks as a pack and retreats after losses", () => {
  const solo = createGame({
    start: asciiStart(["@r....."], legend),
    content: depotContent,
    seed: "solo",
  });
  const attack = (event: ReturnType<typeof run>[number]) =>
    event.actor === 2 && (event.type === "damageTaken" || event.type === "attackMissed");
  expect(run(solo, wait).some(attack)).toBe(false);
  const start = asciiStart([".........", ".@r......", "...r.r...", "........."], legend);
  start.location.entities[1]!.invulnerable = true;
  const pack = createGame({ start, content: depotContent, seed: "social" });
  expect(run(pack, wait).some(attack)).toBe(true);
  const snapshot = pack.snapshot();
  delete snapshot.locations[0]!.entities[3];
  delete snapshot.locations[0]!.entities[4];
  const survivor = loadGame(snapshot, depotContent);
  expect(run(survivor, wait)).toContainEqual(
    expect.objectContaining({ type: "actorFled", actor: 2 }),
  );
});

it("warns before attacking and returns to the post when the hero leaves its territory", () => {
  const start = asciiStart(["G@............"], legend);
  start.location.entities[1]!.invulnerable = true;
  const game = createGame({
    start,
    content: depotContent,
    seed: "territory",
    allowDevCommands: true,
  });
  const events = run(game, wait);
  expect(events).toContainEqual(expect.objectContaining({ type: "territoryWarned", actor: 2 }));
  expect(events.some(({ type }) => type === "damageTaken" || type === "attackMissed")).toBe(false);
  expect(
    run(game, wait).some(({ type }) => type === "damageTaken" || type === "attackMissed"),
  ).toBe(true);
  run(game, { ...hero, type: "dev.teleport", to: { x: 9, y: 0 } });
  run(game, wait);
  const guard = game.state.location.entities[2];
  expect(guard?.position).toEqual({ x: 0, y: 0 });
  expect(guard?.brain?.memory.targetId).toBeUndefined();
});

it("shows an illuminated sleeper under the cursor and wakes it from sound", () => {
  const start = asciiStart(["@.....m....."], legend);
  start.location.entities[2]!.activity = "sleep";
  const game = createGame({ start, content: depotContent, seed: "asleep", allowDevCommands: true });
  run(game, wait);
  expect(game.state.location.entities[2]?.brain?.memory.targetId).toBeUndefined();
  const { term, stack } = world(game);
  const rows = term.toText().split("\n");
  const y = rows.findIndex((line) => line.includes("@"));
  stack.handle({ type: "pointer", kind: "move", cell: { x: rows[y]!.indexOf("@") + 6, y } });
  expect(term.cellAt(rows[y]!.indexOf("@") + 6, y)?.ch).toBe("m");
  const above = Array.from({ length: 4 }, (_, step) => {
    const x = rows[y]!.indexOf("@") + 5 + step;
    return [term.cellAt(x, y - 1)?.overlay?.ch, term.cellAt(x, y)?.overlay?.ch];
  });
  expect(above.flat()).toContain("z");
  expect(term.toText()).toContain("спит");
  expect(
    term
      .toText()
      .split("\n")
      .filter((line) => /мутант|спит/iu.test(line)),
  ).toMatchSnapshot();
  run(game, { ...hero, type: "dev.noise", loudness: 8 });
  expect(game.state.location.entities[2]?.activity).toBe("sleep");
  run(game, { ...hero, type: "dev.noise", loudness: 25 });
  expect(game.state.location.entities[2]?.activity).toBeUndefined();
  run(game, wait);
  expect(game.state.location.entities[2]?.brain?.memory.targetId).toBe(1);
  expect(game.state.location.entities[2]?.position?.x).toBeLessThan(6);
});

it("keeps a cat out of sight in a dark corridor until the courier reloads", () => {
  const start = asciiStart(["@...c......."], legend);
  start.location.lighting = "dark";
  const player = start.location.entities[1]!;
  player.invulnerable = true;
  player.inventory = {
    items: [
      { id: 40, count: 1, templateId: "item.pistol", loaded: 1 },
      { id: 41, count: 5, templateId: "item.ammo" },
    ],
  };
  player.equipment = { hand: 40 };
  const game = createGame({ start, content: depotContent, seed: "reload-window" });
  const first = run(game, wait);
  expect(first.some(({ type }) => type === "attackPrepared")).toBe(false);
  expect(game.state.location.entities[2]?.position).toEqual({ x: 2, y: 0 });
  expect(game.visibilityAt({ x: 2, y: 0 })).toBe("unseen");
  expect(run(game, wait).some(({ type }) => type === "attackPrepared")).toBe(false);
  expect(run(game, { ...hero, type: "reload" })).toContainEqual(
    expect.objectContaining({ type: "attackPrepared", actor: 2 }),
  );
});

it("moves toward a false trail without damage, replays the diversion and resumes looking for the courier", () => {
  const make = (seed: string) =>
    createGame({ start: asciiStart(["@...m......."], legend), content: depotContent, seed });
  const seed = "false-trail";
  const game = make(seed);
  const use = { ...hero, type: "usePsi", ability: "psi.divert", target: { x: 4, y: 0 } } as const;
  const hp = game.state.location.entities[2]?.health?.hp;
  run(game, use);
  expect(game.state.location.entities[2]).toMatchObject({
    health: { hp },
    position: { x: 5, y: 0 },
    brain: { memory: { diversion: { source: 1, point: { x: 8, y: 0 } } } },
  });
  const saved = decodeSave(encodeSave("false trail", game.snapshot()), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const restored = loadGame(saved.value.snapshot, depotContent);
  const commands = [use, ...Array.from({ length: 6 }, () => wait)];
  for (const command of commands.slice(1)) {
    run(game, command);
    run(restored, command);
  }
  expect(game.state.location.entities[2]?.brain?.memory.diversion).toBeUndefined();
  expect(stateHash(restored.state)).toBe(stateHash(game.state));
  expect(replayScenario(make, { version: 1, seed, commands }).hash).toBe(stateHash(game.state));
});

it("records a witnessed habit once and shows it on the journal's habits tab", () => {
  const start = asciiStart(["@....c......."], legend);
  start.location.devices = {
    55: { templateId: "item.flare", position: { x: 3, y: 0 }, startedAt: 0 },
  };
  const game = createGame({ start, content: depotContent, seed: "habits-journal" });
  run(game, wait);
  run(game, wait);
  const note = habitFlag("creature.cat", "fearLight");
  expect(game.state.core.flags?.[note]).toBe(true);
  (game.state.core.statistics.kills as Record<string, number>)["creature.cat"] = 3;
  const { stack, term } = world(game);
  stack.handle({ type: "openJournal" });
  expect(stack.wantsTab).toBe(true);
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toContain("ПОВАДКИ");
  expect(term.toText()).not.toContain("Кошки отходят");
  stack.handle({ type: "confirm" });
  expect(term.toText().match(/Кошки отходят/gu)).toHaveLength(1);
  // The kills go first, the figure in red, and the facts stand across from the photo.
  const rows = term.toText().split("\n");
  const killed = rows.findIndex((row) => row.includes("Убито: 3"));
  expect(killed).toBeGreaterThan(-1);
  const figure = rows[killed]!.indexOf("Убито: 3") + "Убито: ".length;
  expect(term.cellAt(figure, killed)?.fg).toBe("bookRed");
  expect(term.toText()).toMatchSnapshot();
});

it("prevents visual targeting through dense smoke in either direction", () => {
  const start = asciiStart(["@.....s....."], legend);
  start.location.smoke = Object.fromEntries(
    [2, 3, 4].map((i) => [i, { density: 100, until: SMOKE_DURATION }]),
  );
  const game = createGame({ start, content: depotContent, seed: "mutual-smoke" });
  const { location, core } = game.state;
  const player = location.entities[1]!;
  const shooter = location.entities[2]!;
  expect(seesCombatTarget(depotContent, location, player, shooter.position!, core.time)).toBe(
    false,
  );
  expect(seesCombatTarget(depotContent, location, shooter, player.position!, core.time)).toBe(
    false,
  );
  expect(run(game, wait).some(({ type }) => type === "shotFired")).toBe(false);
});

it("loads the v22 example and rejects broken tactical memory", () => {
  const decoded = decodeSave(fixture, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const { locations } = decoded.value.snapshot;
  expect(locations[0]?.entities[2]?.activity).toBe("sleep");
  expect(locations[0]?.entities[3]?.brain?.memory.tactics?.packed).toBe(true);
  expect(decodeSave(encodeSave(decoded.value.name, decoded.value.snapshot), depotContent)).toEqual(
    decoded,
  );
  expect(decodeSave(fixture.replace('"source": 1', '"source": 99'), depotContent).ok).toBe(false);
});

it("bounds time spent planning a group of thirty enemies", () => {
  const rows = ["@..............................", `.${"r".repeat(30)}`, ".".repeat(31)];
  let aiMs = 0;
  const start = asciiStart(rows, legend);
  start.location.entities[1]!.invulnerable = true;
  const game = createGame({
    start,
    content: depotContent,
    seed: "ai-budget",
    profiler: {
      start(label) {
        const began = performance.now();
        return () => {
          if (label === "game.ai") {
            aiMs += performance.now() - began;
          }
        };
      },
    },
  });
  for (let i = 0; i < 6; i += 1) {
    run(game, wait);
  }
  expect(game.state.core.time).toBe(6 * TICKS_PER_SECOND);
  expect(aiMs).toBeGreaterThan(0);
  expect(aiMs).toBeLessThan(400);
});

it("makes the cat avoid a scary flare while a mutant can enter its light", () => {
  const approach = (creature: string) => {
    const start = asciiStart([`@..............${creature}#`], legend);
    start.location.devices = {
      55: { templateId: "item.flare", position: { x: 8, y: 0 }, startedAt: 0 },
    };
    const game = createGame({ start, content: depotContent, seed: "scary-light" });
    run(game, { type: "wait", actor: 1 });
    return game.state.location.entities[2]?.position;
  };
  expect(approach("c")).toEqual({ x: 15, y: 0 });
  expect(approach("m")).toEqual({ x: 14, y: 0 });
});

it("puts out a house lamp when a projectile breaks it", () => {
  const start = asciiStart(["@..L......"], legend);
  start.location.lighting = "dark";
  const player = start.location.entities[1]!;
  player.inventory = { items: [{ id: 40, templateId: "item.pistol", count: 1, loaded: 2 }] };
  player.equipment = { hand: 40 };
  const game = createGame({ start, content: depotContent, seed: "shoot-out-light" });
  expect(game.lightLevel({ x: 3, y: 0 })).toBeGreaterThan(0);
  for (let i = 0; i < 2 && game.state.location.tiles[3] === lightTiles.lamp; i += 1) {
    run(game, { type: "fire", actor: 1, target: { x: 3, y: 0 } });
  }
  expect(game.state.location.tiles[3]).toBe(0);
  expect(game.lightLevel({ x: 3, y: 0 })).toBe(0);
});

it("keeps a sleeping townsperson out of dialogue until they wake up", () => {
  const start = asciiStart(["@g.."], legend);
  start.location.entities[2]!.activity = "sleep";
  const game = createGame({
    start,
    content: depotContent,
    seed: "sleep-talk",
    allowDevCommands: true,
  });
  const talk = { ...hero, type: "talk", target: 2 } as const;
  expect(game.execute(talk)).toMatchObject({ ok: false, reason: "command.npcAsleep" });
  const { term, stack } = world(game);
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Собеседник спит.");
  expect(game.state.core.time).toBe(0);
  run(game, { ...hero, type: "dev.noise", loudness: 25 });
  expect(game.execute(talk).ok).toBe(true);
});

it.each(["approach", "openGate"])("guards the basement after %s, starting neutral", (cause) => {
  const game = createDepotGame("basement-post", { allowDevCommands: true });
  const guard = () =>
    Object.values(game.state.location.entities).find(({ tag }) => tag === basementTags.guard)!;
  const hostile = () =>
    areHostile(depotContent, game.state.location.entities[1]!, guard(), game.state.core);
  run(game, { ...hero, type: "dev.goto", location: "location.lab.basement" });
  expect(hostile()).toBe(false);
  run(game, { ...hero, type: "dev.teleport", to: { x: 5, y: 4 } });
  expect(run(game, wait)).toContainEqual(
    expect.objectContaining({ type: "territoryWarned", actor: guard().id }),
  );
  expect(hostile()).toBe(false);
  if (cause === "approach") {
    run(game, { ...hero, type: "move", direction: "east" });
  } else {
    run(game, { ...hero, type: "dev.terminal", terminal: "terminal.lab" });
    run(game, { ...hero, type: "terminalAction", action: "gate", confirmed: true });
    run(game, { ...hero, type: "endInteraction" });
    run(game, wait);
  }
  expect(hostile()).toBe(true);
});
