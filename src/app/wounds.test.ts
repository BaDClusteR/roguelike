import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { createRngState, Rng } from "../sim/core/rng";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { attackProfile, effectiveStats, zoneArmor } from "../sim/rules/combat";
import { itemsOnFloor } from "../sim/rules/items";
import { bodyZones, chooseZone, sightRadius, woundSeverity, woundsOf } from "../sim/rules/wounds";
import { decodeSave } from "../sim/save/codec";
import fixtureV4 from "../sim/save/examples/v4.json?raw";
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
  "@": { tile: 0, player: true, creature: "creature.courier" },
  B: { tile: 0, creature: "creature.bandit" },
  C: { tile: 0, creature: "creature.cat" },
  X: { tile: 0, creature: "creature.cyborg" },
  M: { tile: 0, creature: "creature.mutant" },
  R: { tile: 0, creature: "creature.rat" },
} as const;
const text = createTranslator("ru", ruMessages, ruLexicon);
const openRoom = [".........", ".@.......", "........."];
const hold = { outcome: "hold", below: 0 } as const;

function map(rows: readonly string[]) {
  return asciiStart(rows, legend, "location.depot");
}

function result(game: Game, command: Command) {
  const outcome = game.execute(command);
  if (!outcome.ok) {
    throw new Error(outcome.reason);
  }
  return outcome.events;
}

function make(rows = openRoom, seed = "wound", content: ContentRegistry = depotContent) {
  return createGame({ content, start: map(rows), seed, allowDevCommands: true });
}

function seedIn(min: number, max: number): string {
  for (let index = 0; index < 1000; index += 1) {
    const seed = `wound-${index}`;
    const roll = new Rng(createRngState(seed)).int(1, 100);
    if (roll >= min && roll <= max) {
      return seed;
    }
  }
  throw new Error("Could not select an attack roll.");
}

function wounds(game: Game, actor = 1) {
  return woundsOf(depotContent, game.state.location.entities[actor]!).map(({ wound }) => wound);
}

function give(game: Game, templateId: keyof typeof depotContent.items) {
  result(game, { type: "dev.give", actor: 1, templateId, count: 1 });
  return game.state.location.entities[1]!.inventory!.items.find(
    (item) => item.templateId === templateId,
  )!.id;
}

function wound(game: Game, zone: string, severity: "light" | "heavy", target = 1) {
  return result(game, { type: "dev.wound", actor: 1, zone, severity, target });
}

function screen(game: Game, dev = false) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text, { dev }));
  return { term, stack };
}

it("shows correctly inflected wound messages for the hero and for NPCs", () => {
  const game = make([".........", ".@.M.....", "........."]);
  wound(game, "leg", "light");
  wound(game, "arm", "heavy");
  wound(game, "leg", "light", 2);
  const entries = game.state.core.log.filter(({ key }) => key.startsWith("log.wound."));

  expect(entries.map(({ key, params }) => text.t(key, params))).toEqual([
    "У вас лёгкая травма · Нога.",
    "У вас тяжёлая травма · Рука.",
    "Мутант · лёгкая травма · Нога.",
  ]);
  const { term } = screen(game);
  expect(term.toText()).toContain("У вас тяжёлая травма · Рука.");
  expect(term.toText()).not.toContain("{actor:nom}");
});

it("rolls weighted zones across 20,000 hits and distinguishes grazing, threshold and critical injuries", () => {
  const rng = new Rng(createRngState("zones"));
  const zones = bodyZones(depotContent, { templateId: "creature.courier" });
  const totals: Record<string, number> = {};
  for (let i = 0; i < 20_000; i += 1) {
    const id = chooseZone(zones, rng)!.id;
    totals[id] = (totals[id] ?? 0) + 1;
  }
  for (const zone of zones) {
    expect(Math.abs(totals[zone.id]! / 200 - zone.weight)).toBeLessThan(1);
  }
  expect(woundSeverity("graze", 25, 25, true)).toBeUndefined();
  expect(woundSeverity("clean", 6, 25, false)).toBeUndefined();
  expect(woundSeverity("clean", 7, 25, false)).toBe("light");
  expect(woundSeverity("clean", 13, 25, false)).toBe("heavy");
  expect(woundSeverity("critical", 1, 25, false)).toBe("light");
  expect(woundSeverity("clean", 5, 25, true)).toBe("light");
});

it("uses zone-specific armor and applies called shot penalties before the aim bonus", () => {
  const zones = bodyZones(depotContent, { templateId: "creature.bandit" });
  const [head, torso, arm] = zones;
  const hero = { templateId: "creature.courier" as const };
  const bandit = {
    id: 2,
    templateId: "creature.bandit" as const,
    equipment: { body: 9 },
    inventory: { items: [{ id: 9, templateId: "item.jacket" as const, count: 1 }] },
  };
  const gun = depotContent.items["item.pistol"].weapon;
  expect(zoneArmor(depotContent, bandit, head)).toBe(0);
  expect(zoneArmor(depotContent, bandit, torso)).toBe(2);
  expect(zoneArmor(depotContent, bandit, arm)).toBe(2);
  const focused = { ...hero, combat: { aim: { target: bandit.id, stacks: 1 } } } as const;
  const difference = (source: typeof hero) =>
    attackProfile(depotContent, source, bandit, gun, 7).clean -
    attackProfile(depotContent, source, bandit, gun, 7, head).clean;
  expect(attackProfile(depotContent, hero, bandit, gun, 7, head).clean).toBeLessThan(
    attackProfile(depotContent, hero, bandit, gun, 7, torso).clean,
  );
  expect(difference(focused)).toBeLessThan(difference(hero));
});

it("records the chosen zone and teaches a visible weakness, while rejecting called attacks at a one-zone target", () => {
  const content: ContentRegistry = {
    ...depotContent,
    creatures: {
      ...depotContent.creatures,
      "creature.mutant": { ...depotContent.creatures["creature.mutant"], brain: undefined },
    },
  };
  const factory = (seed: string) => {
    const start = map([".........", ".@.M.....", "........."]);
    start.location.entities[1]!.inventory = {
      items: [{ id: 20, templateId: "item.pistol", count: 1, loaded: 6 }],
    };
    start.location.entities[1]!.equipment = { hand: 20 };
    return createGame({ content, start, seed, allowDevCommands: true });
  };
  const recording = recordGame(factory(seedIn(14, 40)));
  const game = recording.game;
  const { stack, term } = screen(game);
  stack.handle({ type: "aimZone" });
  // The parts of the body stand around the target, each on the side of its key.
  expect(term.toText()).toMatch(/▌ Голова \d+% ↑/u);
  expect(term.toText()).toMatch(/▌ Нога \d+% ↓/u);
  expect(term.toText()).not.toContain("уязвима");
  expect(term.toText()).not.toContain("бронирована");
  expect(term.toText()).toMatchSnapshot("unknown zones");
  // The first Enter steadies the hand, the second one shoots.
  stack.handle({ type: "confirm" });
  expect(game.state.core.time).toBe(70);
  expect(game.state.location.entities[1]!.combat?.aim?.stacks).toBe(1);
  stack.handle({ type: "confirm" });
  // The aim paid for the called shot: it costs no more than a plain one.
  expect(game.state.core.time).toBe(160);
  expect(game.state.core.knownZones?.["creature.mutant"]).toEqual(["head"]);
  expect(game.state.core.log.some(({ params }) => params.zone === "zone.head")).toBe(true);
  stack.handle({ type: "aimZone" });
  expect(term.toText()).toContain("уязвима");
  expect(term.toText()).not.toContain("бронирована");
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replayScenario(factory, replay!).hash).toBe(stateHash(game.state));
  const rat = make(["@R."]);
  const before = stateHash(rat.state);
  expect(rat.execute({ type: "attack", actor: 1, target: 2, zone: "body" })).toEqual({
    ok: false,
    reason: "command.invalidZone",
  });
  expect(stateHash(rat.state)).toBe(before);
});

it("drops a weapon, blocks a two-handed grip, preserves wounds through a medkit and masks the penalty temporarily", () => {
  const game = make();
  const shotgun = give(game, "item.sawnOff");
  result(game, { type: "equip", actor: 1, slot: "hand", item: shotgun });
  expect(wound(game, "arm", "heavy")).toContainEqual(
    expect.objectContaining({ type: "itemDropped" }),
  );
  const hero = () => game.state.location.entities[1]!;
  expect(hero().equipment?.hand).toBeUndefined();
  expect(itemsOnFloor(game.state.location, hero().position!)[0]?.id).toBe(shotgun);
  result(game, { type: "pickUp", actor: 1, item: shotgun });
  expect(game.execute({ type: "equip", actor: 1, slot: "hand", item: shotgun })).toEqual({
    ok: false,
    reason: "command.cannotGrip",
  });
  const before = effectiveStats(depotContent, hero()).hitBonus;
  result(game, { type: "dev.setHealth", actor: 1, target: 1, hp: 10 });
  result(game, { type: "use", actor: 1, item: give(game, "item.medkit") });
  expect(hero().health?.hp).toBe(22);
  expect(wounds(game)).toEqual([{ zone: "arm", severity: "heavy" }]);
  result(game, { type: "use", actor: 1, item: give(game, "item.analgesic") });
  expect(effectiveStats(depotContent, hero()).hitBonus).toBeGreaterThan(before);
  result(game, { type: "dev.advanceTime", actor: 1, ticks: 60_000 });
  expect(effectiveStats(depotContent, hero()).hitBonus).toBe(before);
  result(game, { type: "use", actor: 1, item: give(game, "item.splint") });
  expect(game.state.core.statistics.itemsUsed).toMatchObject({
    "item.medkit": 1,
    "item.splint": 1,
  });
  expect(wounds(game)).toEqual([{ zone: "arm", severity: "heavy", treated: true }]);
  expect(effectiveStats(depotContent, hero()).hitBonus).toBeGreaterThan(before);
  result(game, { type: "dev.advanceTime", actor: 1, ticks: depotContent.recovery.treatedWound });
  expect(wounds(game)).toEqual([]);
});

it("doubles the price of a heavy-leg step, caps regeneration and uses a bandage to stop persistent bleeding", () => {
  const game = make();
  wound(game, "leg", "heavy");
  result(game, { type: "move", actor: 1, direction: "east" });
  expect(game.state.core.time).toBe(200);
  result(game, { type: "dev.setHealth", actor: 1, target: 1, hp: 18 });
  result(game, { type: "dev.advanceTime", actor: 1, ticks: 4 * depotContent.recovery.interval });
  expect(game.state.location.entities[1]?.health?.hp).toBe(19);
  wound(game, "torso", "heavy");
  expect(game.state.location.entities[1]?.bleeding?.until).toBe(Number.MAX_SAFE_INTEGER);
  result(game, { type: "use", actor: 1, item: give(game, "item.medkit") });
  expect(game.state.location.entities[1]?.bleeding).toBeDefined();
  result(game, { type: "use", actor: 1, item: give(game, "item.bandage") });
  expect(game.state.core.statistics.itemsUsed["item.bandage"]).toBe(1);
  expect(game.state.location.entities[1]?.bleeding).toBeUndefined();
  expect(wounds(game)).toContainEqual({ zone: "torso", severity: "heavy", treated: true });
});

it("accelerates light-wound healing while resting and spends a single turn when staggered", () => {
  const game = make();
  wound(game, "head", "light");
  expect(result(game, { type: "move", actor: 1, direction: "east" })).toContainEqual(
    expect.objectContaining({ type: "actorStaggered" }),
  );
  expect(game.state.location.entities[1]?.position).toEqual({ x: 1, y: 1 });
  const expires = () =>
    game.state.location.entities[1]!.effects!.find(({ wound }) => wound?.zone === "head")
      ?.expiresAt;
  const before = expires()!;
  const start = game.state.core.time;
  result(game, { type: "rest", actor: 1 });
  expect(game.state.core.time - start).toBe(depotContent.recovery.rest);
  expect(expires()).toBe(
    before - depotContent.recovery.rest * (depotContent.recovery.restRate - 1),
  );
});

it("uses Intelligence for treatment time and preserves supplies when nothing needs treatment", () => {
  const first = make();
  const trained = make();
  result(trained, { type: "dev.setStat", actor: 1, attribute: "intelligence", value: 11 });
  for (const game of [first, trained]) {
    const splint = give(game, "item.splint");
    const use = { type: "use", actor: 1, item: splint } as const;
    const before = stateHash(game.state);
    expect(game.execute(use)).toEqual({ ok: false, reason: "command.noTreatment" });
    expect(stateHash(game.state)).toBe(before);
    wound(game, "arm", "heavy");
    result(game, use);
  }
  expect(first.state.core.time).toBe(230);
  expect(trained.state.core.time).toBe(200);
});

it("withdraws a wounded animal, and a wounded cat or cyborg loses its special option even when holding morale", () => {
  const scared = make(["@..C...."]);
  expect(wound(scared, "paws", "light", 2)).toContainEqual(
    expect.objectContaining({ type: "moraleChanged", outcome: "flee" }),
  );
  result(scared, { type: "wait", actor: 1 });
  expect(scared.state.location.blood?.[3]).toBeDefined();

  const firm: ContentRegistry = {
    ...depotContent,
    brains: {
      ...depotContent.brains,
      "brain.cat": { ...depotContent.brains["brain.cat"], morale: hold },
    },
  };
  const cat = make(["@..C...."], "cat-paw", firm);
  wound(cat, "paws", "light", 2);
  const turn = result(cat, { type: "wait", actor: 1 });
  expect(turn.some(({ type }) => type === "attackPrepared" || type === "actorMoved")).toBe(false);
  const cyborg = make(["@....X..."]);
  wound(cyborg, "sensor", "heavy", 2);
  expect(sightRadius(depotContent, cyborg.state.location.entities[2]!)).toBe(1);
  const events = result(cyborg, { type: "wait", actor: 1 });
  expect(events.some(({ type }) => type === "shotFired" || type === "attackPrepared")).toBe(false);
});

it("shows targeted melee, visible limping and treatment in the document", () => {
  const game = make([".........", ".@B......", "........."]);
  wound(game, "leg", "light", 2);
  const { stack, term } = screen(game);
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("b"));
  stack.handle({ type: "pointer", kind: "move", cell: { x: rows[y]!.indexOf("b"), y } });
  expect(term.toText()).toContain("хромает");
  expect(term.toText()).toMatchSnapshot("limping enemy");
  stack.handle({ type: "aimZone" });
  expect(term.toText()).toContain("Прицельный удар");
  expect(term.toText()).toContain("↑ ↓ ← → — зона");
  stack.handle({ type: "cancel" });

  wound(game, "leg", "heavy");
  stack.requestRender();
  stack.handle({ type: "wait" });
  stack.handle({ type: "showWounds" });
  expect(term.toText()).toContain("Травма ноги");
  expect(term.toText()).toContain("нужна шина");
  expect(term.toText()).toContain("Скорость −50 %");
  expect(term.toText()).toMatchSnapshot("wound document");
  // The first sheet shows the same leg on the figure of the body.
  stack.handle({ type: "showWounds" });
  expect(term.toText()).toMatch(/Нога +нужна шина/u);
});

it("round-trips current and treated injuries and keeps deterministic progression after reloading", async () => {
  const portable = decodeSave(fixtureV4, depotContent);
  expect(portable.ok).toBe(true);
  if (portable.ok) {
    const loaded = loadGame(portable.value.snapshot, depotContent);
    expect(wounds(loaded)).toEqual([{ zone: "leg", severity: "heavy" }]);
    expect(loaded.state.core.knownZones).toEqual({ "creature.bandit": ["arm"] });
  }
  const invalid = fixtureV4.replace('"severity": "heavy"', '"severity": "invalid"');
  expect(decodeSave(invalid, depotContent)).toEqual({ ok: false, reason: "save.invalid" });

  let next = 0;
  const saves = new SaveService(
    createMemorySaveStorage(),
    depotContent,
    () => String(++next),
    () => 100,
    () => 1,
  );
  const game = make();
  wound(game, "leg", "heavy");
  wound(game, "arm", "heavy");
  result(game, { type: "use", actor: 1, item: give(game, "item.splint") });
  const first = await saves.save(game, "manual");
  const restored = await saves.load(first.id, (snapshot) =>
    loadGame(snapshot, depotContent, { allowDevCommands: true }),
  );
  expect(restored.snapshot()).toEqual(game.snapshot());
  const move = { type: "move", actor: 1, direction: "east" } as const;
  expect(result(restored, move)).toEqual(result(game, move));
  expect(stateHash(restored.state)).toBe(stateHash(game.state));
});
