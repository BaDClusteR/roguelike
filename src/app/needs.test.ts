import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { TICKS_PER_MINUTE, TICKS_PER_SECOND } from "../sim/core/time";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { effectiveStats } from "../sim/rules/combat";
import { initialNeeds, recoveryPercent } from "../sim/rules/needs";
import { decodeSave, encodeSave } from "../sim/save/codec";
import old from "../sim/save/examples/v15.json?raw";
import example from "../sim/save/examples/v16.json?raw";
import rebalanceFixture from "../sim/save/examples/v21.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createCharacterScreen } from "../ui/screens/character-screen";
import { createWorldScreen } from "../ui/screens/world-screen";

const player = { actor: 1 } as const;
const hour = 60 * TICKS_PER_MINUTE;
const day = 24 * hour;
const rules = depotContent.needs;
const text = createTranslator("ru", ruMessages, ruLexicon);

function scenario(seed = "needs", depletionCanKill = false) {
  const start = asciiStart(["@......s"], {
    "@": { player: true, creature: "creature.courier", tile: 0 },
    ".": { tile: 0 },
    s: { creature: "creature.settler", tile: 0 },
  });
  start.location.entities[3] = { id: 3, object: "object.bed", position: { x: 0, y: 0 } };
  return createGame({
    start,
    seed,
    allowDevCommands: true,
    content: { ...depotContent, needs: { ...rules, depletionCanKill } },
  });
}

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function hero(game: Game) {
  return game.state.location.entities[1]!;
}

function skip(game: Game, ticks: number) {
  return run(game, { type: "dev.skipTime", ...player, ticks });
}

function active(game: Game) {
  return (hero(game).effects ?? []).map(({ effectId }) => effectId);
}

function feed(game: Game) {
  const item = hero(game).inventory?.items.find(
    ({ templateId }) => templateId === "item.cannedFood",
  );
  return run(game, { type: "use", ...player, item: item!.id });
}

it("adds and clears one persistent effect per track at the tick the stage changes", () => {
  const game = scenario();
  expect(hero(game).needs).toEqual(initialNeeds(rules));
  expect(game.state.location.entities[2]?.needs).toBeUndefined();
  skip(game, 15 * hour - 1);
  expect(active(game)).toEqual([]);
  const events = skip(game, 1);
  expect(events.map((event) => [event.type, event.at])).toEqual([
    ["needChanged", 15 * hour],
    ["memoOpened", 15 * hour],
  ]);
  expect(active(game)).toEqual(["effect.hungry"]);
  skip(game, 23 * hour);
  expect(active(game)).toEqual(["effect.hungry", "effect.tired"]);
  skip(game, 10 * hour);
  expect(active(game)).toEqual(["effect.tired", "effect.emaciated"]);
  skip(game, 9 * hour);
  expect(active(game)).toEqual(["effect.emaciated", "effect.drowsy"]);
  expect(game.state.core.log.filter(({ key }) => key === "log.need.changed")).toHaveLength(4);
  run(game, { type: "dev.setNeed", ...player, gauge: "satiety", percent: 100 });
  expect(active(game)).toEqual(["effect.drowsy"]);
  expect(game.state.core.log.at(-1)?.key).toBe("log.need.satiety.normal");
});

it("gives identical values and stage changes over eight hours in one jump or thousands of steps", () => {
  const fresh = () => {
    const game = scenario("skip");
    skip(game, 15 * hour - TICKS_PER_SECOND);
    return game;
  };
  const fast = fresh();
  const small = fresh();
  skip(fast, 8 * hour);
  for (let step = 0; step < 8 * 360; step += 1) {
    skip(small, 10 * TICKS_PER_SECOND);
  }
  expect(hero(small).needs).toEqual(hero(fast).needs);
  expect(active(small)).toEqual(active(fast));
  expect(small.state.core.log).toEqual(fast.state.core.log);
});

it("lets the courier eat and sleep regularly for a month without penalties", () => {
  const game = scenario("month");
  for (let cycle = 0; cycle < 32; cycle += 1) {
    run(game, { type: "dev.give", ...player, templateId: "item.cannedFood", count: 2 });
    skip(game, 12 * hour);
    feed(game);
    skip(game, 4 * hour);
    run(game, { type: "sleep", ...player });
    feed(game);
    expect(active(game)).toEqual([]);
  }
  expect(game.state.core.time).toBeGreaterThanOrEqual(28 * day);
  expect(game.state.core.log.some(({ key }) => key === "log.need.changed")).toBe(false);
});

it("reduces health and Psi recovery and accuracy but keeps hunger from cutting maximum HP", () => {
  const compare = (satiety: number, rest: number) => {
    const game = scenario();
    run(game, { type: "dev.setNeed", ...player, gauge: "satiety", percent: satiety });
    run(game, { type: "dev.setNeed", ...player, gauge: "rest", percent: rest });
    expect(hero(game).health?.hp).toBe(32);
    const { strength, hitBonus, speed } = effectiveStats(depotContent, hero(game));
    return {
      health: recoveryPercent(depotContent, hero(game), "healthRecovery"),
      psi: recoveryPercent(depotContent, hero(game), "psiRecovery"),
      strength,
      hitBonus,
      speed,
    };
  };
  expect(compare(100, 100)).toEqual({
    health: 100,
    psi: 100,
    strength: 6,
    hitBonus: 0,
    speed: 100,
  });
  const mild = compare(70, 37);
  const worse = compare(22, 20);
  expect(mild.health).toBeLessThan(100);
  expect(mild.health).toBeGreaterThan(worse.health);
  expect(mild.psi).toBeGreaterThan(worse.psi);
  expect(mild.speed).toBeGreaterThan(worse.speed);
  expect(compare(0, 0)).toEqual({ health: 0, psi: 40, strength: 3, hitBonus: -12, speed: 76 });
});

it("starts harm gradually at empty needs and still supports nonlethal scenarios", () => {
  const safe = scenario("safe");
  expect(skip(safe, 60 * day).some(({ type }) => type === "effectDamage")).toBe(false);
  expect(hero(safe).health?.hp).toBe(32);
  expect(active(safe)).toEqual(["effect.exhausted", "effect.starving"]);
  const lethal = scenario("lethal", true);
  skip(lethal, 67 * hour - 1);
  expect(hero(lethal).health?.hp).toBe(32);
  expect(skip(lethal, 1)).toContainEqual(
    expect.objectContaining({ type: "effectDamage", cause: "effect.exhausted", amount: 1 }),
  );
  expect(hero(lethal).health?.hp).toBe(31);
  expect(skip(lethal, 6 * hour)).toContainEqual(
    expect.objectContaining({ type: "effectDamage", cause: "effect.starving", amount: 2 }),
  );
  expect(skip(lethal, 60 * day)).toContainEqual(expect.objectContaining({ type: "playerDied" }));
  expect(hero(lethal)).toBeUndefined();
});

it("lets prolonged exhaustion cause damage even while the courier keeps eating", () => {
  const game = scenario("no-sleep", true);
  run(game, { type: "dev.setNeed", ...player, gauge: "rest", percent: 0 });
  skip(game, 10 * hour);
  expect(hero(game).health?.hp).toBe(27);
  expect(active(game)).toEqual(["effect.exhausted"]);
});

it("caps meals at full and restores only the time actually slept when poison wakes the courier", () => {
  const game = scenario("interrupted");
  run(game, { type: "dev.give", ...player, templateId: "item.cannedFood", count: 1 });
  feed(game);
  expect(hero(game).needs?.satiety).toBe(rules.satiety.maximum - 2 * TICKS_PER_SECOND);
  run(game, { type: "dev.setNeed", ...player, gauge: "rest", percent: 0 });
  run(game, { type: "dev.effect", ...player, effectId: "effect.poison" });
  const before = hero(game).needs!.satiety;
  expect(run(game, { type: "sleep", ...player })).toContainEqual(
    expect.objectContaining({
      type: "timePassed",
      interrupted: "damage",
      elapsed: TICKS_PER_SECOND,
    }),
  );
  expect(hero(game).needs).toEqual({
    satiety: before - TICKS_PER_SECOND,
    rest: 10 * TICKS_PER_SECOND,
  });
});

it("round-trips needs and their effects, replays eating and sleeping, and initializes older saves", () => {
  const seed = "needs-replay";
  const game = scenario(seed);
  const foodItem = game.state.core.nextId;
  const commands = [
    { type: "dev.give", ...player, templateId: "item.cannedFood", count: 1 },
    { type: "dev.skipTime", ...player, ticks: 18 * hour },
    { type: "use", ...player, item: foodItem },
    { type: "sleep", ...player },
  ] as const satisfies readonly Command[];
  commands.forEach((command) => run(game, command));
  expect(active(game)).toEqual([]);
  expect(replayScenario(scenario, { version: 1, seed, commands }).hash).toBe(stateHash(game.state));
  const saved = decodeSave(encodeSave("needs", game.snapshot()), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  expect(stateHash(loadGame(saved.value.snapshot, depotContent).state)).toBe(stateHash(game.state));
  const migrated = decodeSave(old, depotContent);
  expect(migrated).toMatchObject({
    ok: true,
    value: { snapshot: { locations: [{ entities: { 1: { needs: initialNeeds(rules) } } }] } },
  });
  const portable = decodeSave(example, depotContent);
  if (!portable.ok) {
    throw new Error(portable.reason);
  }
  expect(active(loadGame(portable.value.snapshot, depotContent))).toEqual([
    "effect.hungry",
    "effect.tired",
  ]);
  expect(decodeSave(example.replace('"rest": 8640000', '"rest": -1'), depotContent)).toMatchObject({
    ok: false,
  });
  expect(decodeSave(rebalanceFixture, depotContent)).toMatchObject({ ok: true });
  expect(
    decodeSave(rebalanceFixture.replace("effect.exhausted", "effect.tired"), depotContent),
  ).toMatchObject({ ok: false });
});

it("shows needs only when relevant in the HUD and keeps both gauges on the character sheet", () => {
  const game = scenario();
  const terminal = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(terminal, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const status = () => terminal.toText().split("\n").slice(-3, -1).join("\n");
  expect(status()).toMatchSnapshot("normal");
  run(game, { type: "dev.setNeed", ...player, gauge: "satiety", percent: 75 });
  stack.requestRender();
  expect(status()).toContain("Голод");
  expect(status()).toMatchSnapshot("hunger");
  run(game, { type: "dev.setNeed", ...player, gauge: "rest", percent: 40 });
  run(game, { type: "dev.effect", ...player, effectId: "effect.poison" });
  stack.requestRender();
  expect(status()).toMatch(/Голод.*Недосып.*Отравление/u);
  expect(status()).toMatchSnapshot("both needs alongside poison");
  stack.push(
    createCharacterScreen({
      stack,
      game,
      content: depotContent,
      text,
      spend: (attribute) => game.execute({ type: "spendSkillPoint", ...player, attribute }),
    }),
  );
  expect(terminal.toText()).toMatch(/Сытость.*Лёгкий голод/u);
  expect(terminal.toText()).toMatch(/Бодрость.*Лёгкая усталость/u);
  expect(terminal.toText()).not.toMatch(/Голод.*\d+ с/u);
});

it.each([
  [0, "text", 0],
  [450, "warn", 15],
  [600, "hostile", 30],
  [700, "danger", 60],
] as const)(
  "shows the cargo weight and applies the walking effort at %i rounds",
  (count, tone, extra) => {
    const start = asciiStart(["@...."], {
      "@": { player: true, creature: "creature.courier", tile: 0 },
      ".": { tile: 0 },
    });
    if (count) {
      start.location.entities[1]!.inventory = {
        items: [{ id: 10, templateId: "item.ammo", count }],
      };
    }
    const game = createGame({ content: depotContent, seed: "carry", start });
    const term = new MemoryTerminal(80, 25);
    const stack = new ScreenStack(term, (draw) => draw());
    stack.push(createWorldScreen(stack, game, depotContent, text));
    const label = `${count / 50}/15 кг`;
    const hud = term.toText().split("\n");
    const row = hud.findIndex((line) => line.includes(label));
    expect(term.cellAt(hud[row]!.indexOf(label), row)?.fg).toBe(tone);
    const before = hero(game).needs!.rest;
    run(game, { ...player, type: "move", direction: "east" });
    const tick = game.state.core.time;
    expect(before - hero(game).needs!.rest).toBe(tick + Math.floor((tick * extra) / 100));
    run(game, { ...player, type: "wait" });
    expect(before - hero(game).needs!.rest).toBe(
      game.state.core.time + Math.floor((tick * extra) / 100),
    );
  },
);

it("blocks movement without spending time when a strength loss makes the carried load excessive", () => {
  const start = asciiStart(["@...."], {
    "@": { player: true, creature: "creature.courier", tile: 0 },
    ".": { tile: 0 },
  });
  start.location.entities[1]!.inventory = {
    items: [{ id: 10, templateId: "item.ammo", count: 700 }],
  };
  const game = createGame({
    content: depotContent,
    seed: "carry-limit",
    start,
    allowDevCommands: true,
  });
  run(game, { ...player, type: "dev.setStat", attribute: "strength", value: 5 });
  const before = game.state.core.time;
  expect(game.execute({ ...player, type: "move", direction: "east" })).toMatchObject({
    ok: false,
    reason: "command.overloaded",
  });
  expect(game.state.core.time).toBe(before);
  expect(hero(game).position).toEqual({ x: 0, y: 0 });
  run(game, { ...player, type: "drop", item: 10, count: 100 });
  run(game, { ...player, type: "move", direction: "east" });
  expect(hero(game).position).toEqual({ x: 1, y: 0 });
});
