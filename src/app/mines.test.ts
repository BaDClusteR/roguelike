import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { recordGame } from "../dev/replay";
import { createGame, loadGame } from "../sim/game";
import { avoidsMine, handBurstChance, mineAt } from "../sim/rules/ordnance";
import { slotItem } from "../sim/rules/items";
import { woundsOf } from "../sim/rules/wounds";
import { decodeSave, encodeSave } from "../sim/save/codec";
import type { Command } from "../sim/commands/command";
import type { LaidMine } from "../sim/rules/ordnance";
import type { ItemInstance } from "../sim/state/items";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import saved52 from "../sim/save/examples/v52.json?raw";
import saved55 from "../sim/save/examples/v55.json?raw";

const actor = 1;

type Start = ReturnType<typeof asciiStart>;

function setup(
  map: readonly string[],
  items: readonly ItemInstance[] = [],
  seed = "mines",
  prepare?: (start: Start) => void,
) {
  const start = asciiStart(map, {
    "@": { tile: 0, player: true, creature: "creature.courier" },
    ".": { tile: 0 },
    "#": { tile: 1 },
    M: { tile: 0, creature: "creature.mutant" },
    N: { tile: 0, creature: "creature.rat" },
    B: { tile: 0, creature: "creature.bandit" },
  });
  const hero = start.location.entities[actor]!;
  hero.inventory = { items: items.map((item) => ({ ...item })) };
  prepare?.(start);
  return createGame({ start, content: depotContent, seed, allowDevCommands: true });
}

const hero = (game: ReturnType<typeof setup>) => game.state.location.entities[actor]!;
const mine = (count = 2, age?: number): ItemInstance => ({
  id: 30,
  templateId: "item.mine",
  count,
  ...(age && { age }),
});

it("hangs a found grenade on an empty belt, and a dead one nowhere", () => {
  const game = setup(["@......"], [], "mines", ({ location }) => {
    location.entities[40] = {
      id: 40,
      position: { x: 0, y: 0 },
      item: { id: 40, templateId: "item.fragGrenade", count: 2 },
    };
  });
  expect(game.execute({ type: "pickUp", actor, item: 40 }).ok).toBe(true);
  expect(slotItem(hero(game), "belt")?.templateId).toBe("item.fragGrenade");
  const dead = setup(["@......"], [{ id: 41, templateId: "item.fragGrenade", count: 1, age: 95 }]);
  expect(dead.execute({ type: "equip", actor, item: 41, slot: "belt" })).toMatchObject({
    ok: false,
    reason: "command.deadOrdnance",
  });
});

it("lays a mine that its owner steps over safely and takes back", () => {
  const game = setup(["@......"], [mine()], "mines", ({ location }) => {
    location.entities[actor]!.equipment = { belt: 30 };
  });
  const result = game.execute({
    type: "throw",
    actor,
    item: 30,
    target: { x: 0, y: 0 },
    mode: "lay",
  });
  expect(result.ok && result.events.map(({ type }) => type)).toContain("mineLaid");
  expect(mineAt(game.state.location, { x: 0, y: 0 })?.mine.owner).toBe(actor);
  expect(slotItem(hero(game), "belt")?.count).toBe(1);
  expect(game.execute({ type: "move", actor, direction: "east" }).ok).toBe(true);
  const back = game.execute({ type: "move", actor, direction: "west" });
  expect(back.ok && back.events.some(({ type }) => type.startsWith("mine"))).toBe(false);
  expect(hero(game).position).toEqual({ x: 0, y: 0 });
  const taken = game.execute({ type: "disarm", actor, target: { x: 0, y: 0 } });
  expect(taken.ok && taken.events).toContainEqual(
    expect.objectContaining({ type: "mineDisarmed", outcome: "safe" }),
  );
  expect(game.state.location.mines).toBeUndefined();
});

it("blows up a mutant that walks onto the mine and tears its legs", () => {
  const game = setup(["@.......M"], [], "mines", ({ location }) => {
    location.mines = {
      50: { templateId: "item.mine", position: { x: 7, y: 0 }, owner: actor, laidAt: 0 },
    };
    location.entities[2]!.invulnerable = true;
  });
  const location = game.state.location;
  const walker = location.entities[2]!;
  for (let turn = 0; turn < 12 && location.mines; turn += 1) {
    expect(game.execute({ type: "wait", actor }).ok).toBe(true);
  }
  expect(location.mines?.[50]).toBeUndefined();
  const torn = woundsOf(depotContent, location.entities[2] ?? walker);
  expect(torn.some(({ zone, wound }) => zone.limb === "feet" && wound.severity === "heavy")).toBe(
    true,
  );
});

it("keeps people off a mine while they keep their head, and beasts never", () => {
  const laid = { templateId: "item.mine" as const, position: { x: 0, y: 0 }, laidAt: 0 };
  expect(
    avoidsMine(depotContent, { id: 5, brainProfile: "brain.bandit", fleeing: false }, laid),
  ).toBe(true);
  expect(
    avoidsMine(depotContent, { id: 5, brainProfile: "brain.bandit", fleeing: true }, laid),
  ).toBe(false);
  expect(
    avoidsMine(depotContent, { id: 5, brainProfile: "brain.mutant", fleeing: false }, laid),
  ).toBe(false);
  expect(avoidsMine(depotContent, { id: 5, fleeing: true }, { ...laid, owner: 5 })).toBe(true);
});

const laid = (x: number, more: Partial<LaidMine> = {}): LaidMine => ({
  templateId: "item.mine",
  position: { x, y: 0 },
  laidAt: 0,
  ...more,
});

/** Plays the same command with many seeds and counts what comes of it. */
function outcomes(
  command: Command,
  more: Partial<LaidMine>,
  stats: Partial<Record<"dexterity" | "technique" | "attention", number>>,
  count = 200,
) {
  const seen: Record<string, number> = {};
  for (let index = 0; index < count; index += 1) {
    const game = setup(["@......"], [], `mine ${index}`, ({ location }) => {
      location.mines = { 50: laid(1, more) };
      location.entities[actor]!.invulnerable = true;
    });
    for (const [attribute, value] of Object.entries(stats)) {
      game.execute({
        type: "dev.setStat",
        actor,
        attribute: attribute as keyof typeof stats,
        value,
      });
    }
    const result = game.execute(command);
    for (const event of result.ok ? result.events : []) {
      const name = event.type === "mineDisarmed" ? event.outcome : event.type;
      seen[name] = (seen[name] ?? 0) + 1;
    }
  }
  return (name: string) => (seen[name] ?? 0) / count;
}

const east = { type: "move", actor, direction: "east" } as const;
const disarm = { type: "disarm", actor, target: { x: 1, y: 0 } } as const;

it("lets an old mine click under a foot and lie there as dead iron", () => {
  let clicked = 0;
  for (let index = 0; index < 20; index += 1) {
    const game = setup(["@......"], [], `click ${index}`, ({ location }) => {
      location.mines = { 50: laid(1, { age: 95 }) };
    });
    const result = game.execute(east);
    if (result.ok && result.events.some(({ type }) => type === "ordnanceFailed")) {
      clicked += 1;
      const left = Object.values(game.state.location.entities).find(({ item }) => item?.id === 50);
      expect(left?.item).toMatchObject({ templateId: "item.mine", age: 95 });
    }
  }
  expect(clicked).toBeGreaterThan(5);
});

it("lets dexterity put the foot beside a mine, more often beside a known one", () => {
  const known = outcomes(east, { noticed: true }, { dexterity: 8 });
  const unknown = outcomes(east, {}, { dexterity: 8 });
  const clumsy = outcomes(east, { noticed: true }, { dexterity: 1 });
  expect(known("mineSidestepped")).toBeGreaterThan(unknown("mineSidestepped") + 0.15);
  expect(known("mineSidestepped")).toBeGreaterThan(clumsy("mineSidestepped") + 0.15);
  expect(clumsy("mineSidestepped")).toBeGreaterThan(0.1);
  expect(clumsy("mineTriggered")).toBeGreaterThan(0.5);
});

it("takes a mine out, spoils it, fails or sets it off, and good hands do better", () => {
  const none = outcomes(disarm, {}, { technique: 0 });
  const good = outcomes(disarm, {}, { technique: 9 });
  for (const outcome of ["safe", "spoiled", "held", "ordnanceFailed"]) {
    expect(none(outcome), outcome).toBeGreaterThan(0);
  }
  expect(good("safe")).toBeGreaterThan(none("safe") + 0.4);
  // Every failure makes the next one much worse.
  const again = outcomes(disarm, { tries: 2, noticed: true }, { technique: 0 });
  expect(again("ordnanceFailed")).toBeGreaterThan(none("ordnanceFailed") + 0.3);
});

it("counts the failures and marks the mine that has been touched", () => {
  for (let index = 0; index < 40; index += 1) {
    const game = setup(["@......"], [], `held ${index}`, ({ location }) => {
      location.mines = { 50: laid(1) };
    });
    const result = game.execute(disarm);
    if (result.ok && result.events.some((e) => e.type === "mineDisarmed" && e.outcome === "held")) {
      expect(game.state.location.mines?.[50]).toMatchObject({ noticed: true, tries: 1 });
      expect(game.state.core.log.at(-1)?.key).toBe("log.mineDisarmed.held");
      return;
    }
  }
  throw new Error("The mine has never held in forty tries.");
});

it("makes a mine out the sooner the higher the attention is, but never through a wall", () => {
  const walk = (map: string, attention: number, index: number) => {
    const game = setup([map], [], `notice ${index}`, ({ location }) => {
      location.mines = { 50: laid(7) };
    });
    game.execute({ type: "dev.setStat", actor, attribute: "attention", value: attention });
    for (let turn = 0; turn < 5; turn += 1) {
      game.execute(east);
    }
    return !!game.state.location.mines?.[50]?.noticed;
  };
  const share = (map: string, attention: number) =>
    Array.from({ length: 100 }, (_, index) => walk(map, attention, index)).filter(Boolean).length;
  const dull = share("@.........", 0);
  const sharp = share("@.........", 9);
  expect(dull).toBeGreaterThan(5);
  expect(dull).toBeLessThan(60);
  expect(sharp).toBeGreaterThan(90);
  expect(share("@.....#...", 9)).toBe(0);
});

it("loads a save with a noticed mine that has been touched, and rejects a broken one", () => {
  const saved = decodeSave(saved55, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { mines } = loadGame(saved.value.snapshot, depotContent).state.location;
  expect(Object.values(mines ?? {})).toMatchObject([{ noticed: true, tries: 2 }]);
  expect(decodeSave(encodeSave(saved.value.name, saved.value.snapshot), depotContent)).toEqual(
    saved,
  );
  for (const [from, to] of [
    ['"noticed": true', '"noticed": false'],
    ['"tries": 2', '"tries": 0'],
  ] as const) {
    expect(saved55).toContain(from);
    expect(decodeSave(saved55.replace(from, to), depotContent).ok, to).toBe(false);
  }
});

it("blows a grenade up where it lands, or after its fuse", () => {
  const grenade = { id: 31, templateId: "item.fragGrenade", count: 2 } as const;
  const game = setup(["@...........N"], [grenade]);
  const thrown = game.execute({
    type: "throw",
    actor,
    item: 31,
    target: { x: 5, y: 0 },
    mode: "impact",
  });
  expect(thrown.ok && thrown.events.some(({ type }) => type === "explosion")).toBe(true);
  expect(game.state.location.scheduled).toBeUndefined();
  const timed = game.execute({ type: "throw", actor, item: 31, target: { x: 5, y: 0 } });
  expect(timed.ok && timed.events.some(({ type }) => type === "explosion")).toBe(false);
  expect(Object.values(game.state.location.scheduled ?? {})).toHaveLength(1);
});

it("sets off a laid mine with a blast beside it, but never a charge that rust has killed", () => {
  const grenade = { id: 31, templateId: "item.fragGrenade", count: 1 } as const;
  const game = setup(["@..............."], [grenade], "chain", ({ location }) => {
    location.mines = { 50: { templateId: "item.mine", position: { x: 8, y: 0 }, laidAt: 0 } };
    location.entities[51] = {
      id: 51,
      position: { x: 5, y: 0 },
      item: { id: 51, templateId: "item.fragGrenade", count: 1, age: 95 },
    };
  });
  const thrown = game.execute({
    type: "throw",
    actor,
    item: 31,
    target: { x: 6, y: 0 },
    mode: "impact",
  });
  expect(thrown.ok && thrown.events.filter(({ type }) => type === "explosion")).toHaveLength(2);
  expect(game.state.location.mines).toBeUndefined();
});

it("lets a nearly dead grenade go off in the hand, throwing the hero to the left and back", () => {
  expect(handBurstChance(60)).toBe(0);
  expect(handBurstChance(89)).toBe(15);
  for (let index = 0; index < 400; index += 1) {
    const game = setup(
      ["#########", "#.......#", "#...@...#", "#.......#", "#########"],
      [{ id: 31, templateId: "item.fragGrenade", count: 1, age: 89 }],
      `burst ${index}`,
      ({ location }) => {
        location.entities[actor]!.invulnerable = true;
      },
    );
    const result = game.execute({
      type: "throw",
      actor,
      item: 31,
      target: { x: 4, y: 1 },
      mode: "impact",
    });
    if (!result.ok || !result.events.some((event) => event.type === "ordnanceFailed")) {
      continue;
    }
    const position = hero(game).position!;
    // Thrown to the north: the left is the west, the back is the south.
    expect(position.x).toBeLessThan(4);
    expect(position.y).toBeGreaterThanOrEqual(2);
    expect(
      woundsOf(depotContent, hero(game)).some(
        ({ zone, wound }) => zone.limb === "hands" && wound.severity === "heavy",
      ),
    ).toBe(true);
    return;
  }
  throw new Error("No grenade went off in the hand in four hundred tries.");
});

it("keeps mines, the belt and a silent fuse in a save and replays them alike", () => {
  const start = () => {
    return setup(
      ["@...........N"],
      [mine(), { id: 31, templateId: "item.fragGrenade", count: 2, age: 70 }],
      "mines",
      ({ location }) => {
        location.entities[actor]!.equipment = { belt: 31 };
      },
    );
  };
  const game = start();
  const recording = recordGame(game);
  const play = recording.game;
  play.execute({ type: "throw", actor, item: 30, target: { x: 0, y: 0 }, mode: "lay" });
  play.execute({ type: "throw", actor, item: 31, target: { x: 5, y: 0 } });
  play.execute({ type: "move", actor, direction: "east" });
  expect(recording.replay().commands).toHaveLength(3);
  const decoded = decodeSave(encodeSave("mines", game.snapshot()), depotContent);
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) {
    return;
  }
  const restored = loadGame(decoded.value.snapshot, depotContent);
  expect(restored.state.location.mines).toEqual(game.state.location.mines);
  expect(restored.state.location.scheduled).toEqual(game.state.location.scheduled);
  expect(slotItem(restored.state.location.entities[actor]!, "belt")?.id).toBe(31);
  const replayed = replayScenario(start, recording.replay());
  expect(replayed.hash).toBe(stateHash(game.state));
});

it("reads a version 52 save with a belt, a laid mine and parts on a gun", () => {
  const saved = decodeSave(saved52, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const game = loadGame(saved.value.snapshot, depotContent);
  const owner = game.state.location.entities[actor]!;
  expect(slotItem(owner, "belt")?.templateId).toBe("item.mine");
  expect(slotItem(owner, "hand")?.fittings).toEqual(["item.silencer", "item.pistolMagazine"]);
  expect(mineAt(game.state.location, { x: 5, y: 1 })?.mine.owner).toBe(actor);
  expect(decodeSave(encodeSave(saved.value.name, game.snapshot()), depotContent)).toEqual(saved);
  for (const [from, to] of [
    ['"item.pistolMagazine"', '"item.machinePistolMagazine"'],
    ['"loaded": 11', '"loaded": 13'],
    ['"owner": 1', '"owner": 99'],
    ['"laidAt": 0', '"laidAt": 5'],
  ] as const) {
    const broken = saved52.replace(from, to);
    expect(broken).not.toBe(saved52);
    expect(decodeSave(broken, depotContent).ok, to).toBe(false);
  }
});
