import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { ammoAvailable, heldGun } from "../sim/rules/items";
import { decodeSave, encodeSave } from "../sim/save/codec";
import stagedSave from "../sim/save/examples/v25.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import type { ContentRegistry } from "../sim/templates";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

type GunId =
  | "item.pistol"
  | "item.machinePistol"
  | "item.revolver"
  | "item.sawnOff"
  | "item.shotgun"
  | "item.rocketLauncher";

const text = createTranslator("ru", ruMessages, ruLexicon);
const reload = { type: "reload", actor: 1 } as const;
const wait = { type: "wait", actor: 1 } as const;

function scenario(gun: GunId, loaded: number, reserve: number, row = "@.........") {
  const start = asciiStart([row], {
    "@": { tile: 0, player: true, creature: "creature.courier" },
    ".": { tile: 0 },
    b: { tile: 0, creature: "creature.bandit" },
    r: { tile: 0, creature: "creature.rat" },
  });
  const hero = start.location.entities[1]!;
  const { ammo } = depotContent.items[gun].weapon;
  hero.inventory = { items: [{ id: 20, templateId: gun, count: 1, loaded }] };
  if (reserve) {
    hero.inventory.items.push({ id: 21, templateId: ammo, count: reserve });
  }
  hero.equipment = { hand: 20 };
  return start;
}

function run(game: Game, command: Command, observer?: Parameters<Game["execute"]>[1]) {
  const result = game.execute(command, observer);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function supplies(game: Game) {
  const hero = game.state.location.entities[1]!;
  const gun = heldGun(depotContent, hero)!;
  return { loaded: gun.item.loaded, reserve: ammoAvailable(hero, gun.template.weapon.ammo) };
}

function screen(
  game: Game,
  animateShot?: NonNullable<Parameters<typeof createWorldScreen>[4]>["animateShot"],
) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text, { animateShot }));
  return { term, stack };
}

it.each([1, 2, 5])("fires only the available rounds when the magazine holds %i", (loaded) => {
  const game = createGame({
    start: scenario("item.machinePistol", loaded, 0),
    content: depotContent,
    seed: "burst-count",
  });
  const events = run(game, { type: "fire", actor: 1, target: { x: 7, y: 0 } });
  const fired = events.filter(({ type }) => type === "shotFired");
  expect(fired).toHaveLength(Math.min(loaded, 3));
  expect(fired.every(({ at }) => at === 0)).toBe(true);
  expect(supplies(game)).toEqual({ loaded: Math.max(0, loaded - 3), reserve: 0 });
  expect(game.state.core.time).toBe(130);
  expect(
    events.filter((event) => event.type === "noiseEmitted" && event.kind === "shot"),
  ).toHaveLength(1);
});

it("traces each shot through the world left by the previous hit, including in replays", () => {
  const content = {
    ...depotContent,
    terminals: {
      "terminal.fixture": { nameKey: "terminal.lab.name", actions: [], mail: [], durability: 1 },
    },
  } satisfies ContentRegistry;
  const make = (seed: string) => {
    const start = scenario("item.machinePistol", 3, 0, "@...r.....");
    const hero = start.location.entities[1]!;
    hero.stats = { dexterity: 30 };
    const rat = start.location.entities[2]!;
    rat.health = { hp: 1 };
    rat.actor!.nextActAt = 500;
    start.location.entities[3] = { id: 3, terminal: "terminal.fixture", position: { x: 2, y: 0 } };
    return createGame({ start, content, seed });
  };
  const recording = recordGame(make("burst-retrace"));
  const { game } = recording;
  const beforeEachShot: (readonly number[])[] = [];
  const events = run(game, { type: "fire", actor: 1, target: { x: 7, y: 0 } }, (map, visual) => {
    if (visual?.kind === "shot") {
      beforeEachShot.push(
        Object.values(map.entities)
          .filter((entity) => entity.terminal || entity.actor)
          .map(({ id }) => id),
      );
    }
  });
  expect(
    events.flatMap((event) => (event.type === "shotFired" ? [event.impact.kind] : [])),
  ).toEqual(["object", "actor", "cell"]);
  expect(beforeEachShot).toEqual([[1, 2, 3], [1, 2], [1]]);
  expect(game.state.core.statistics).toMatchObject({
    shots: { "item.machinePistol": { fired: 3, hit: 1 } },
    kills: { "creature.rat": 1 },
    damageDealt: 1,
    strongest: { creature: "creature.rat" },
    strongestHit: { amount: 1, cause: { weapon: "item.machinePistol" } },
  });
  const { stack, term } = screen(game);
  stack.handle({ type: "openCharacter" });
  stack.handle({ type: "showStatistics" });
  expect(term.toText()).toMatch(/ИЗ ЧЕГО СТРЕЛЯЛИ.*\n.*1 из 3/u);
  expect(term.toText()).toContain("33%");
  // The fallen stand by their letters.
  expect(term.toText()).toMatch(/Крыса +×1\s/u);
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay).toEqual(recording.replay());
  expect(replayScenario(make, replay!).hash).toBe(stateHash(game.state));
  const saved = decodeSave(encodeSave("burst", game.snapshot()), content);
  expect(saved.ok).toBe(true);
  if (saved.ok) {
    expect(stateHash(loadGame(saved.value.snapshot, content).state)).toBe(stateHash(game.state));
  }
});

it.each([
  ["item.pistol", 1, 4, 5, 0],
  ["item.pistol", 1, 8, 6, 3],
  ["item.sawnOff", 0, 4, 1, 3],
  ["item.shotgun", 1, 4, 2, 3],
  ["item.revolver", 1, 4, 2, 3],
] as const)(
  "reloads %s once per command",
  (weapon, loaded, reserve, expectedLoaded, expectedReserve) => {
    const game = createGame({
      start: scenario(weapon, loaded, reserve),
      content: depotContent,
      seed: "reload",
    });
    expect(run(game, reload)).toContainEqual(
      expect.objectContaining({
        type: "weaponReloaded",
        count: expectedLoaded - loaded,
      }),
    );
    expect(supplies(game)).toEqual({ loaded: expectedLoaded, reserve: expectedReserve });
  },
);

it("charges the launcher over two separate actions and lets movement cancel without taking ammo", () => {
  const game = createGame({
    start: scenario("item.rocketLauncher", 0, 2),
    content: depotContent,
    seed: "cancel-reload",
  });
  const { term, stack } = screen(game);
  expect(term.toText()).toContain("два действия");
  const startTime = game.state.core.time;
  stack.handle({ type: "reload" });
  expect(term.toText()).toContain("Перезарядка 1/2");
  const afterFirst = game.state.core.time;
  expect(afterFirst).toBeGreaterThan(startTime);
  expect(supplies(game)).toEqual({ loaded: 0, reserve: 2 });

  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).not.toContain("Перезарядка 1/2");
  expect(game.state.location.entities[1]?.combat?.reloadItem).toBeUndefined();
  expect(supplies(game)).toEqual({ loaded: 0, reserve: 2 });

  stack.handle({ type: "reload" });
  expect(supplies(game)).toEqual({ loaded: 0, reserve: 2 });
  const beforeSecond = game.state.core.time;
  stack.handle({ type: "reload" });
  expect(game.state.core.time - beforeSecond).toBe(afterFirst - startTime);
  expect(supplies(game)).toEqual({ loaded: 1, reserve: 1 });
  expect(term.toText()).toContain("Ракетница 1/1");
  expect(term.toText()).not.toContain("Перезарядка 1/2");
});

it("can resume or interrupt the saved first stage with the same deterministic result", () => {
  const fixture = decodeSave(stagedSave, depotContent);
  if (!fixture.ok) {
    throw new Error(fixture.reason);
  }
  const game = loadGame(fixture.value.snapshot, depotContent);
  const restarted = loadGame(fixture.value.snapshot, depotContent);
  expect(supplies(game)).toEqual({ loaded: 0, reserve: 2 });
  expect(game.state.location.entities[1]?.combat?.reloadItem).toBe(20);
  expect(decodeSave(encodeSave(fixture.value.name, game.snapshot()), depotContent)).toEqual(
    fixture,
  );
  expect(
    decodeSave(stagedSave.replace('"reloadItem": 20', '"reloadItem": 21'), depotContent).ok,
  ).toBe(false);
  run(game, reload);
  expect(supplies(game)).toEqual({ loaded: 1, reserve: 1 });
  run(restarted, wait);
  run(restarted, reload);
  expect(supplies(restarted)).toEqual({ loaded: 0, reserve: 2 });

  const make = (seed: string) =>
    createGame({ start: scenario("item.rocketLauncher", 0, 2), content: depotContent, seed });
  const replayed = recordGame(make("staged-replay"));
  for (const command of [reload, wait, reload, reload]) {
    run(replayed.game, command);
  }
  expect(replayScenario(make, replayed.replay()).hash).toBe(stateHash(replayed.game.state));
});

it("lets an enemy move between steps and leaves the important notice in control", () => {
  const start = scenario("item.rocketLauncher", 0, 2, "@............b.....");
  const bandit = start.location.entities[2]!;
  bandit.inventory = { items: [] };
  bandit.brain = {
    profileId: "brain.bandit",
    memory: { targetId: 1, lastSeenAt: { x: 1, y: 0 } },
  };
  const game = createGame({ start, content: depotContent, seed: "dangerous-reload" });
  const { term, stack } = screen(game);
  stack.handle({ type: "reload" });
  expect(game.state.location.entities[2]?.position?.x).toBe(12);
  expect(term.toText()).toContain("Пробел");
  const time = game.state.core.time;
  stack.handle({ type: "reload" });
  expect(game.state.core.time).toBe(time);
  expect(supplies(game)).toEqual({ loaded: 0, reserve: 2 });
  stack.handle({ type: "wait" });
  expect(game.state.core.time).toBe(time);
  expect(term.toText()).toContain("Перезарядка 1/2");
  stack.handle({ type: "reload" });
  expect(supplies(game)).toEqual({ loaded: 1, reserve: 1 });
});

it("shows a partial burst in the aim prompt and animates one projectile and impact at a time", () => {
  const start = scenario("item.machinePistol", 2, 3);
  start.location.entities[2] = { id: 2, terminal: "terminal.fixture", position: { x: 2, y: 0 } };
  const content = {
    ...depotContent,
    terminals: {
      "terminal.fixture": { nameKey: "terminal.lab.name", actions: [], mail: [], durability: 1 },
    },
  } satisfies ContentRegistry;
  const game = createGame({ start, content, seed: "burst-animation" });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let paint: ((progress: number | undefined) => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, content, text, {
      animateShot(callback, count) {
        expect(count).toBe(2);
        paint = callback;
      },
    }),
  );
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("@"));
  const x = rows[y]!.indexOf("@");
  stack.handle({ type: "aimShot" });
  stack.handle({ type: "pointer", kind: "click", cell: { x: x + 7, y } });
  expect(term.toText()).toContain("очередь ×3 · расход 2");
  stack.handle({ type: "confirm" });
  expect(paint).toBeDefined();
  const time = game.state.core.time;
  stack.handle({ type: "wait" });
  expect(game.state.core.time).toBe(time);
  paint?.(0.4);
  expect(term.cellAt(x + 2, y)?.ch).toBe("*");
  expect(term.cellAt(x + 5, y)?.ch).not.toBe("∙");
  paint?.(0.46);
  expect(term.cellAt(x + 2, y)?.ch).not.toBe("*");
  paint?.(0.85);
  expect(term.cellAt(x + 2, y)?.ch).not.toBe("*");
  expect(term.cellAt(x + 5, y)?.ch).toBe("∙");
  paint?.(undefined);
  expect(term.toText()).toContain("Автопистолет 0/12");
});
