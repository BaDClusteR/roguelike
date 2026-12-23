import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { combatant } from "../sim/commands/actor-death";
import type { Command, TurnCommand } from "../sim/commands/command";
import { applyEffect } from "../sim/commands/effects";
import { reactToMorale } from "../sim/commands/morale";
import { executeTurn } from "../sim/commands/turn";
import { createRngState, Rng } from "../sim/core/rng";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import {
  attackProfile,
  duelExpectations,
  effectiveRange,
  effectiveStats,
  hasPerk,
  meleeWeapon,
  weaponCost,
} from "../sim/rules/combat";
import { itemsOnFloor } from "../sim/rules/items";
import { psiCost } from "../sim/rules/psi";
import { areHostile } from "../sim/rules/relations";
import { doorAt } from "../sim/rules/terrain";
import { createState } from "../sim/state/create-state";
import { SpatialIndex } from "../sim/state/spatial-index";
import type { Actor } from "../sim/state/state";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import type { ContentRegistry } from "../sim/templates";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createMemorySaveStorage } from "./memory-save-storage";
import { SaveService } from "./save-service";

const legend = {
  ".": { tile: 0 },
  "#": { tile: 1 },
  "@": { tile: 0, player: true, creature: "creature.courier" },
  C: { tile: 0, creature: "creature.cat" },
  B: { tile: 0, creature: "creature.bandit" },
  G: { tile: 0, creature: "creature.banditShooter" },
  R: { tile: 0, creature: "creature.rat" },
  M: { tile: 0, creature: "creature.mutant" },
  X: { tile: 0, creature: "creature.cyborg" },
  S: { tile: 0, creature: "creature.settler" },
} as const;

function start(rows: readonly string[]) {
  return asciiStart(rows, legend, "location.depot");
}

const stationary: ContentRegistry = {
  ...depotContent,
  creatures: {
    ...depotContent.creatures,
    "creature.settler": { ...depotContent.creatures["creature.settler"], brain: undefined },
  },
};

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function seedFor(low: number, high: number): string {
  for (let i = 0; i < 1000; i += 1) {
    const seed = `depth-${i}`;
    const roll = new Rng(createRngState(seed)).int(1, 100);
    if (roll >= low && roll <= high) {
      return seed;
    }
  }
  throw new Error("No seed in the requested band.");
}

function equip(
  gameStart: ReturnType<typeof start>,
  actor = 1,
  weapon: "item.pistol" | "item.knife" = "item.pistol",
): void {
  const entity = gameStart.location.entities[actor]!;
  entity.inventory = {
    items: [
      {
        id: actor + 20,
        templateId: weapon,
        count: 1,
        ...(weapon === "item.pistol" ? { loaded: 6 } : {}),
      },
    ],
  };
  entity.equipment = { hand: actor + 20 };
}

it("keeps every authored duel inside its clean-hit corridor", () => {
  const duels = duelExpectations(depotContent);
  expect(duels).toHaveLength(depotContent.duels.length);
  expect(
    duels.filter(({ expected, minimum, maximum }) => expected < minimum || expected > maximum),
  ).toEqual([]);
});

it("unlocks each perk at its permanent threshold and uses the same combat timing rules", () => {
  const effect = { effectId: "effect.test", expiresAt: 999, stacks: 1 } as const;
  const content: ContentRegistry = {
    ...depotContent,
    effects: {
      ...depotContent.effects,
      "effect.test": {
        nameKey: "test",
        duration: 999,
        kind: "buff",
        stacking: { kind: "refresh" },
        modifiers: { strength: 4, dexterity: 4, intelligence: 4 },
      },
    },
  };
  for (const perk of depotContent.perks) {
    const tooLow = { stats: { [perk.attribute]: perk.threshold - 1 }, effects: [effect] };
    expect(effectiveStats(content, tooLow)[perk.attribute]).toBeGreaterThan(perk.threshold);
    expect(hasPerk(content, tooLow, perk.rule)).toBe(false);
    expect(hasPerk(content, { stats: { [perk.attribute]: perk.threshold } }, perk.rule)).toBe(true);
  }
  const pistol = depotContent.items["item.pistol"].weapon;
  expect(effectiveRange({ strength: 5, dexterity: 8, intelligence: 5, armor: 0 }, pistol)).toBe(
    pistol.effectiveRange + 1,
  );
  expect(weaponCost(content, { stats: { dexterity: 7 } }, pistol, "reload")).toBe(105);
  expect(weaponCost(content, { stats: { dexterity: 9 } }, pistol, "aim")).toBe(35);
  const shotgun = depotContent.items["item.sawnOff"].weapon;
  const weak = { stats: { strength: 6 } };
  const strong = { stats: { strength: 8 } };
  expect(weaponCost(content, weak, shotgun, "attack")).toBeGreaterThan(
    weaponCost(content, strong, shotgun, "attack"),
  );
  expect(attackProfile(content, weak, {}, shotgun).clean).toBeLessThan(
    attackProfile(content, strong, {}, shotgun).clean,
  );
  expect(weaponCost(content, { stats: { strength: 11 } }, shotgun, "attack")).toBe(
    shotgun.fireCost,
  );
  const focused = { combat: { aim: { target: 2, stacks: 1 } } } as const;
  expect(
    attackProfile(content, { ...focused, stats: { intelligence: 9 } }, { id: 2 }, pistol).critical,
  ).toBeGreaterThan(attackProfile(content, focused, { id: 2 }, pistol).critical);
  expect(psiCost(content, { stats: { intelligence: 11 } }, 6)).toBe(4);
});

it("takes time to aim at one target, caps the bonus and drops aim after movement, a different shot or lost sight", () => {
  const gameStart = start(["...S.......", "@..........", "........S.."]);
  equip(gameStart);
  const game = createGame({ content: stationary, start: gameStart, seed: "aim-depth" });
  const aim = () => game.state.location.entities[1]?.combat?.aim;
  const target = { type: "aim", actor: 1, target: 2 } as const;
  run(game, target);
  expect(game.state.core.time).toBe(70);
  const entry = game.state.core.log.find(({ key }) => key === "log.attackAimed");
  expect(entry).toBeDefined();
  const text = createTranslator("ru", ruMessages, ruLexicon);
  expect(text.t(entry!.key, entry!.params)).toMatch(/^Вы взяли на прицел [^{}]+\.$/u);
  run(game, target);
  expect(aim()?.stacks).toBe(2);
  expect(game.execute(target)).toEqual({ ok: false, reason: "command.aimMax" });
  const { entities } = game.state.location;
  const gun = depotContent.items["item.pistol"].weapon;
  const scoped = attackProfile(stationary, entities[1]!, entities[2]!, gun, 8);
  expect(scoped.reach).toBe(6);
  expect(scoped.clean).toBeGreaterThan(
    attackProfile(stationary, entities[1]!, entities[3]!, gun, 8).clean,
  );
  run(game, { type: "move", actor: 1, direction: "east" });
  expect(aim()).toBeUndefined();
  run(game, target);
  run(game, { type: "fire", actor: 1, target: 3 });
  expect(aim()).toBeUndefined();

  const blocked = start(["@..S."]);
  equip(blocked);
  const index = 1;
  blocked.location.doors = { [index]: { openTile: 0, closedTile: 7, open: true } };
  const doorway = createGame({ content: stationary, start: blocked, seed: "lost-aim" });
  run(doorway, target);
  run(doorway, { type: "closeDoor", actor: 1, target: { x: 1, y: 0 } });
  expect(doorway.state.location.entities[1]?.combat?.aim).toBeUndefined();
});

it("drops the aim when the target steps aside and after every shot", () => {
  const gameStart = start(["@...S...."]);
  equip(gameStart);
  const game = createGame({
    content: stationary,
    start: gameStart,
    seed: "aim-reset",
    allowDevCommands: true,
  });
  const aim = () => game.state.location.entities[1]?.combat?.aim;
  // In the open a called shot needs the aim taken a turn before.
  expect(game.execute({ type: "fire", actor: 1, target: 2, zone: "torso" })).toMatchObject({
    ok: false,
    reason: "command.notAimed",
  });
  run(game, { type: "aim", actor: 1, target: 2 });
  expect(aim()).toMatchObject({ target: 2, stacks: 1, position: { x: 4, y: 0 } });
  // A push of the mind sends the target a few cells back: the aim was at the old place.
  run(game, { type: "dev.setPsi", actor: 1, points: 20 });
  run(game, { type: "usePsi", actor: 1, ability: "psi.push", target: { x: 4, y: 0 } });
  expect(game.state.location.entities[2]?.position?.x).toBeGreaterThan(4);
  expect(aim()).toBeUndefined();
  run(game, { type: "aim", actor: 1, target: 2 });
  run(game, { type: "fire", actor: 1, target: 2, zone: "torso" });
  expect(aim()).toBeUndefined();
});

it("refuses a called shot past the aimed range and lets a plain one go", () => {
  const gameStart = start(["@........S..."]);
  equip(gameStart);
  const game = createGame({ content: stationary, start: gameStart, seed: "far-aim" });
  run(game, { type: "aim", actor: 1, target: 2 });
  expect(game.execute({ type: "fire", actor: 1, target: 2, zone: "head" })).toMatchObject({
    ok: false,
    reason: "command.tooFarToAim",
  });
  expect(game.execute({ type: "fire", actor: 1, target: 2 }).ok).toBe(true);
});

it("shoots past a corner by the shoulder and calls a shot from there in one turn", () => {
  const gameStart = start(["........S", ".....#...", "....@....", "........."]);
  equip(gameStart);
  const game = createGame({ content: stationary, start: gameStart, seed: "corner" });
  const shot = run(game, { type: "fire", actor: 1, target: 2, zone: "torso" });
  expect(shot.find(({ type }) => type === "shotFired")).toMatchObject({
    impact: { kind: "actor", target: 2 },
  });
  // The cost of a plain shot: the corner holds the hand steady.
  const plain = start(["........S", ".....#...", "....@....", "........."]);
  equip(plain);
  const other = createGame({ content: stationary, start: plain, seed: "corner" });
  run(other, { type: "fire", actor: 1, target: 2 });
  expect(game.state.core.time).toBe(other.state.core.time);

  // A wall with no free cell beside the shooter stops the bullet.
  const shut = start(["........S", ".....#...", "....@#...", "........."]);
  equip(shut);
  const walled = createGame({ content: stationary, start: shut, seed: "corner" });
  const stopped = run(walled, { type: "fire", actor: 1, target: 2 });
  expect(stopped.find(({ type }) => type === "shotFired")).toMatchObject({
    impact: { kind: "terrain", position: { x: 5, y: 1 } },
  });
});

it("lets a distant shooter take aim when the hero stays put", () => {
  const gameStart = start(["@......G.."]);
  equip(gameStart, 2);
  const content: ContentRegistry = {
    ...depotContent,
    brains: {
      ...depotContent.brains,
      "brain.shooter": {
        ...depotContent.brains["brain.shooter"],
        behaviors: ["rangedAttack", "idle"],
      },
    },
  };
  const game = createGame({ content, start: gameStart, seed: "npc-aim" });
  const events = run(game, { type: "wait", actor: 1 });
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "attackAimed",
      actor: 2,
      target: expect.objectContaining({ id: 1 }),
    }),
  );
  expect(game.state.core.log).toContainEqual(
    expect.objectContaining({ key: "log.aimedAtPlayer", priority: "important" }),
  );
  const moving = run(game, { type: "move", actor: 1, direction: "east" });
  expect(moving).toContainEqual(expect.objectContaining({ type: "shotFired", actor: 2 }));
  expect(moving.some(({ type }) => type === "attackAimed")).toBe(false);
});

it("moves an NPC out of another actor's threatened area when there is a safe step", () => {
  const gameStart = start(["........", "........", ".@.SM...", "........", "........"]);
  const mutant = gameStart.location.entities[3]!;
  mutant.actor!.nextActAt = 150;
  mutant.combat = {
    preparation: {
      cells: [
        { x: 3, y: 2 },
        { x: 3, y: 1 },
      ],
    },
  };
  const game = createGame({ content: depotContent, start: gameStart, seed: "avoid-sweep" });
  const events = run(game, { type: "wait", actor: 1 });
  expect(events).toContainEqual(expect.objectContaining({ type: "actorMoved", actor: 2 }));
  const position = game.state.location.entities[2]?.position;
  expect(position).not.toEqual({ x: 3, y: 2 });
  expect(position).not.toEqual({ x: 3, y: 1 });
});

it("uses Heavy Hand only on a clean hit and never applies weapon effects on a graze", () => {
  const content: ContentRegistry = {
    ...stationary,
    creatures: {
      ...stationary.creatures,
      "creature.courier": {
        ...depotContent.creatures["creature.courier"],
        naturalWeapon: {
          ...depotContent.creatures["creature.courier"].naturalWeapon,
          drawsBlood: true,
          onHit: { effectId: "effect.poison", chance: 100 },
        },
      },
    },
  };
  function scenario(low: number, high: number) {
    const gameStart = start(["@S.."]);
    gameStart.location.entities[1]!.stats = { strength: 7, dexterity: 5 };
    const game = createGame({ content, start: gameStart, seed: seedFor(low, high) });
    const events = run(game, { type: "attack", actor: 1, target: 2 });
    return { game, events };
  }
  const graze = scenario(81, 95);
  expect(graze.events.find(({ type }) => type === "damageTaken")).toMatchObject({
    quality: "graze",
  });
  expect(graze.game.state.location.entities[2]?.position).toEqual({ x: 1, y: 0 });
  expect(graze.game.state.location.blood).toBeUndefined();
  expect(graze.game.state.location.entities[2]?.effects).toBeUndefined();
  const clean = scenario(10, 60);
  expect(clean.events.find(({ type }) => type === "damageTaken")).toMatchObject({
    quality: "clean",
  });
  expect(clean.game.state.location.entities[2]?.position).toEqual({ x: 2, y: 0 });
  expect(clean.game.state.location.entities[2]?.effects).toContainEqual(
    expect.objectContaining({ effectId: "effect.poison" }),
  );
});

it("breaks aim on a clean hit and lets Sidestep demote only the first such melee attack", () => {
  const gameStart = start([".S@.."]);
  gameStart.location.entities[1]!.stats = { dexterity: 11 };
  gameStart.location.entities[1]!.combat = { aim: { target: 2, stacks: 1 } };
  const state = createState(stationary, seedFor(10, 40), gameStart);
  const spatial = new SpatialIndex(state.location);
  const hero = state.location.entities[1]!;
  const rival = state.location.entities[2]!;
  const attack = { type: "attack", actor: 2, target: 1 } as const;
  const strike = () => {
    state.core.rng = createRngState(seedFor(10, 40));
    const result = executeTurn(state, stationary, spatial, rival as Actor, attack);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    return result.events[0];
  };
  expect(strike()).toMatchObject({ quality: "graze" });
  expect(hero.combat?.aim?.stacks).toBe(1);
  expect(strike()).toMatchObject({ quality: "clean" });
  expect(hero.combat?.aim).toBeUndefined();
  executeTurn(state, stationary, spatial, hero as Actor, { type: "wait", actor: 1 });
  expect(strike()).toMatchObject({ quality: "graze" });
});

it("forces a locked door only after reaching the strength perk and spends a turn doing so", () => {
  const gameStart = start(["@..."]);
  gameStart.location.doors = { 1: { openTile: 8, closedTile: 7, open: false, locked: true } };
  gameStart.location.tiles[1] = 7;
  const game = createGame({
    content: depotContent,
    start: gameStart,
    seed: "force-lock",
    allowDevCommands: true,
  });
  const target = { x: 1, y: 0 };
  const command = { type: "forceDoor", actor: 1, target } as const;
  expect(game.execute(command)).toEqual({ ok: false, reason: "command.noDoorPerk" });
  expect(game.execute({ type: "openDoor", actor: 1, target })).toEqual({
    ok: false,
    reason: "command.doorLocked",
  });
  run(game, { type: "dev.setStat", actor: 1, attribute: "strength", value: 17 });
  expect(game.execute(command)).toEqual({ ok: false, reason: "command.noDoorPerk" });
  run(game, { type: "dev.setStat", actor: 1, attribute: "strength", value: 18 });
  expect(run(game, command)).toContainEqual(expect.objectContaining({ type: "doorForced" }));
  expect(game.state.core.time).toBe(140);
  expect(doorAt(game.state.location, target)).toMatchObject({ open: true });
  expect(doorAt(game.state.location, target)?.locked).toBeUndefined();
});

it("surrenders, drops the equipped weapon, pays XP exactly once and records a later attack", () => {
  const factory = (seed: string) => {
    const gameStart = start(["@B..."]);
    equip(gameStart, 2, "item.knife");
    return createGame({ content: depotContent, start: gameStart, seed, allowDevCommands: true });
  };
  const seed = seedFor(10, 60);
  const recording = recordGame(factory(seed));
  const game = recording.game;
  run(game, { type: "dev.setHealth", actor: 1, target: 2, hp: 8 });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const screen = createWorldScreen(
    stack,
    game,
    depotContent,
    createTranslator("ru", ruMessages, ruLexicon),
  );
  stack.push(screen);
  const attack = { type: "attack", actor: 1, target: 2 } as const;
  const result = run(game, attack);
  expect(result).toContainEqual(
    expect.objectContaining({ type: "moraleChanged", outcome: "surrender", xp: 18 }),
  );
  const { entities } = game.state.location;
  expect(areHostile(depotContent, entities[1]!, entities[2]!)).toBe(false);
  expect(itemsOnFloor(game.state.location, { x: 1, y: 0 })[0]?.templateId).toBe("item.knife");
  expect(result.some((event) => event.type === "damageTaken" && event.actor === 2)).toBe(false);
  stack.requestRender();
  expect(term.toText()).toContain("умоляет пощадить");
  const lines = term.toText().split("\n");
  const y = lines.findIndex((line) => line.includes("умоляет пощадить"));
  const x = lines[y]!.indexOf("умоляет пощадить");
  expect(term.cellAt(x, y)?.fg).toBe("warn");
  expect(term.cellAt(x, y)?.opacity).toBeUndefined();
  expect(term.toText()).toContain("Пробел");
  const at = game.state.core.time;
  stack.handle({ type: "move", direction: "east", repeat: true });
  expect(game.state.core.time).toBe(at);
  expect(screen.isAwaitingNotice()).toBe(true);
  stack.handle({ type: "wait" });
  expect(screen.isAwaitingNotice()).toBe(false);
  expect(game.state.core.time).toBe(at);
  run(game, { type: "dev.setHealth", actor: 1, target: 2, hp: 1 });
  for (let i = 0; i < 10 && game.state.location.entities[2]; i += 1) {
    run(game, attack);
  }
  expect(game.state.location.entities[2]).toBeUndefined();
  expect(game.state.core.attackedSurrendered).toBe(true);
  expect(game.state.location.entities[1]?.progression?.xp).toBe(35);
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay).toBeDefined();
  expect(replayScenario(factory, replay!).hash).toBe(stateHash(game.state));
});

it("routes morale by ally death and by isolation against multiple enemies", () => {
  const map = start(["@RRMC.X.."]);
  const state = createState(depotContent, "morale-events", map);
  const rat = state.location.entities[2]!;
  expect(
    reactToMorale(state, depotContent, {
      type: "actorDied",
      at: 0,
      actor: 3,
      fallen: combatant(state.location.entities[3]!, { x: 2, y: 0 }),
      killer: 1,
      faction: rat.faction,
    }),
  ).toContainEqual(expect.objectContaining({ actor: 2, outcome: "flee" }));
  const wounded = createState(depotContent, "morale-wounds", start(["@..M..X.."]));
  const mutant = wounded.location.entities[2]!;
  const machine = wounded.location.entities[3]!;
  const hero = wounded.location.entities[1]!;
  for (const enemy of [mutant, machine]) {
    enemy.health!.hp = 1;
    const result = reactToMorale(wounded, depotContent, {
      type: "damageTaken",
      at: 0,
      actor: 1,
      attacker: combatant(hero, hero.position!),
      target: combatant(enemy, enemy.position!),
      quality: "clean",
      amount: 2,
      verbKey: "verb.hit",
    });
    if (enemy === mutant) {
      expect(result).toContainEqual(
        expect.objectContaining({ actor: mutant.id, outcome: "enrage" }),
      );
      expect(effectiveStats(depotContent, mutant).speed).toBeGreaterThan(60);
    } else {
      expect(machine.combat?.morale).toBeUndefined();
    }
  }
  const lone = createState(depotContent, "outnumbered", start(["@B.S.."]));
  lone.location.entities[2]!.hostileTo = [1, 3];
  const events = reactToMorale(lone, depotContent, {
    type: "actorMoved",
    actor: 1,
    at: 0,
    from: { x: 1, y: 0 },
    to: { x: 0, y: 0 },
  });
  expect(events).toContainEqual(expect.objectContaining({ actor: 2, outcome: "surrender" }));
});

it("lets a merchant guard fire at a wild cat without the courier taking sides", () => {
  const fixture = asciiStart(["@.....g...c....."], {
    "@": { tile: 0, player: true, creature: "creature.courier" },
    ".": { tile: 0 },
    g: { tile: 0, creature: "creature.settlementGuard" },
    c: { tile: 0, creature: "creature.cat" },
  });
  fixture.location.entities[1]!.invulnerable = true;
  const game = createGame({ start: fixture, content: depotContent, seed: "defend-the-camp" });
  const events = Array.from({ length: 7 }, () => run(game, { type: "wait", actor: 1 })).flat();
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "shotFired",
      actor: 2,
      impact: expect.objectContaining({ kind: "actor", target: 3 }),
    }),
  );
  expect(game.state.core.factions?.["faction.settlers"]).toBeUndefined();
});

it.each([
  ["creature.cat", "c"],
  ["creature.cyborg", "ϟ"],
] as const)(
  "animates the prepared attack of %s across its cells before accepting input",
  (creature, effect) => {
    const fixture = asciiStart(["@...X......"], {
      "@": { tile: 0, player: true, creature: "creature.courier" },
      ".": { tile: 0 },
      X: { tile: 0, creature },
    });
    fixture.location.entities[1]!.invulnerable = true;
    fixture.location.entities[2]!.combat = {
      preparation: {
        cells: [
          { x: 3, y: 0 },
          { x: 2, y: 0 },
          { x: 1, y: 0 },
        ],
      },
    };
    const game = createGame({ start: fixture, content: depotContent, seed: "special-animation" });
    const term = new MemoryTerminal(80, 25);
    const stack = new ScreenStack(term, (draw) => draw());
    const text = createTranslator("ru", ruMessages, ruLexicon);
    let paint: ((progress: number | undefined) => void) | undefined;
    stack.push(
      createWorldScreen(stack, game, depotContent, text, {
        animateSpecial(callback) {
          paint = callback;
        },
      }),
    );
    const rows = term.toText().split("\n");
    const y = rows.findIndex((row) => row.includes("@"));
    const x = rows[y]!.indexOf("@");
    stack.handle({ type: "wait" });
    expect(paint).toBeDefined();
    paint?.(0.5);
    expect(term.cellAt(x + 2, y)?.ch).toBe(effect);
    if (creature === "creature.cat") {
      expect(term.cellAt(x + 4, y)?.ch).not.toBe("c");
    } else {
      expect(term.cellAt(x + 2, y)?.fg).toBe("neutral");
    }
    const time = game.state.core.time;
    stack.handle({ type: "wait" });
    expect(game.state.core.time).toBe(time);
    paint?.(undefined);
    stack.handle({ type: "wait" });
    expect(game.state.core.time).toBeGreaterThan(time);
  },
);

it("shows the predicted attack with Trained Eye, marks the leap, saves it, then misses the dodging hero", async () => {
  const map = [".........", ".........", "..@..C...", ".........", "........."];
  const factory = (seed: string) =>
    createGame({ content: depotContent, start: start(map), seed, allowDevCommands: true });
  const recording = recordGame(factory("cat-leap"));
  const game = recording.game;
  run(game, { type: "dev.setStat", actor: 1, attribute: "intelligence", value: 7 });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(
    createWorldScreen(stack, game, depotContent, createTranslator("ru", ruMessages, ruLexicon)),
  );
  function glyph(ch: string) {
    for (let y = 0; y < term.rows; y += 1) {
      for (let x = 0; x < term.cols; x += 1) {
        if (term.cellAt(x, y)?.ch === ch) {
          return { x, y };
        }
      }
    }
    throw new Error(`Missing ${ch}`);
  }
  stack.handle({ type: "pointer", kind: "move", cell: glyph("c") });
  expect(term.toText()).toContain("14/14");
  expect(term.toText()).toContain("риск спецатаки");
  const wait = { type: "wait", actor: 1 } as const;
  expect(run(game, wait)).toContainEqual(
    expect.objectContaining({ type: "attackPrepared", actor: 2 }),
  );
  stack.requestRender();
  expect(term.toText()).toContain("прижалась к полу");
  expect(term.cellAt(glyph("!").x, glyph("!").y)?.fg).toBe("warn");
  expect(term.toText()).toMatchSnapshot("leap warning");
  let nextSaveId = 0;
  const save = new SaveService(
    createMemorySaveStorage(),
    depotContent,
    () => String(++nextSaveId),
    () => 100,
    () => 1,
  );
  const header = await save.save(game, "manual");
  const restore = await save.load(header.id, (snapshot) =>
    loadGame(snapshot, depotContent, { allowDevCommands: true }),
  );
  expect(restore.snapshot()).toEqual(game.snapshot());
  const dodge = { type: "move", actor: 1, direction: "south" } as const;
  const events = run(game, dodge);
  expect(run(restore, dodge)).toEqual(events);
  expect(events).toContainEqual(
    expect.objectContaining({ type: "specialReleased", threatensPlayer: false }),
  );
  expect(game.state.location.entities[2]?.combat?.exposed).toBe(true);
  expect(game.state.location.entities[1]?.health?.hp).toBe(32);
  expect(stateHash(restore.state)).toBe(stateHash(game.state));
  const { core } = game.state;
  expect(core.statistics.saves).toBe(1);
  expect(replayScenario(factory, recording.replay()).hash).toBe(
    stateHash({ ...game.state, core: { ...core, statistics: { ...core.statistics, saves: 0 } } }),
  );
  const exposed = game.state.location.entities[2]!;
  const hero = game.state.location.entities[1]!;
  const weapon = meleeWeapon(depotContent, hero);
  expect(attackProfile(depotContent, hero, exposed, weapon).clean).toBeGreaterThan(
    attackProfile(depotContent, hero, { ...exposed, combat: {} }, weapon).clean,
  );
});

it("resolves special attacks against the marked cells and interrupts preparation on push or stun", () => {
  function battle() {
    const state = createState(depotContent, seedFor(10, 40), start([".....", ".@M..", "...S."]));
    const spatial = new SpatialIndex(state.location);
    const resolve = (command: TurnCommand) => {
      const actor = state.location.entities[command.actor] as Actor;
      const result = executeTurn(state, depotContent, spatial, actor, command);
      if (!result.ok) {
        throw new Error(result.reason);
      }
      return result.events;
    };
    return { state, resolve };
  }
  for (const type of ["push", "weapon", "stun", "release"] as const) {
    const { state, resolve } = battle();
    expect(resolve({ type: "prepareAttack", actor: 2, target: { x: 1, y: 1 } })).toContainEqual(
      expect.objectContaining({ type: "attackPrepared", threatensPlayer: true }),
    );
    if (type === "push") {
      resolve({ type: "usePsi", actor: 1, ability: "psi.push", target: 2 });
      expect(state.location.entities[2]?.combat?.preparation).toBeUndefined();
    } else if (type === "weapon") {
      state.location.entities[1]!.stats = { strength: 7 };
      expect(resolve({ type: "attack", actor: 1, target: 2 })[0]).toMatchObject({
        quality: "clean",
      });
      expect(state.location.entities[2]?.combat?.preparation).toBeUndefined();
    } else if (type === "stun") {
      applyEffect(state, depotContent, state.location.entities[2]!, "effect.stun");
      expect(state.location.entities[2]?.combat?.preparation).toBeUndefined();
    } else {
      const event = resolve({ type: "releaseAttack", actor: 2 });
      expect(event).toContainEqual(
        expect.objectContaining({
          type: "damageTaken",
          target: expect.objectContaining({ id: 1 }),
        }),
      );
      expect(event).toContainEqual(
        expect.objectContaining({
          type: "damageTaken",
          target: expect.objectContaining({ id: 3 }),
        }),
      );
      expect(state.location.entities[1]?.health?.hp).toBeLessThan(32);
    }
  }
});
