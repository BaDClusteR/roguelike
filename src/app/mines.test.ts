import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { recordGame } from "../dev/replay";
import { createGame, loadGame } from "../sim/game";
import { avoidsMine, handBurstChance, mineAt } from "../sim/rules/ordnance";
import { slotItem } from "../sim/rules/items";
import { woundsOf } from "../sim/rules/wounds";
import { decodeSave, encodeSave } from "../sim/save/codec";
import type { ItemInstance } from "../sim/state/items";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import saved52 from "../sim/save/examples/v52.json?raw";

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

it("lays a mine under the feet that its owner never steps on again", () => {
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
  expect(game.execute({ type: "move", actor, direction: "west" })).toMatchObject({
    ok: false,
    reason: "command.ownMine",
  });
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

it("lets an old mine click under a foot and lie there as dead iron", () => {
  const game = setup(["@......"], [], "mines", ({ location }) => {
    location.mines = {
      50: { templateId: "item.mine", position: { x: 1, y: 0 }, age: 95, laidAt: 0 },
    };
  });
  const result = game.execute({ type: "move", actor, direction: "east" });
  expect(result.ok && result.events).toContainEqual(
    expect.objectContaining({ type: "ordnanceFailed", failure: "click" }),
  );
  const left = Object.values(game.state.location.entities).find(({ item }) => item?.id === 50);
  expect(left?.item).toMatchObject({ templateId: "item.mine", age: 95 });
});

it("takes a mine out of the ground with good hands", () => {
  let taken = 0;
  for (let index = 0; index < 12; index += 1) {
    const game = setup(["@......"], [], `disarm ${index}`, ({ location }) => {
      location.mines = { 50: { templateId: "item.mine", position: { x: 1, y: 0 }, laidAt: 0 } };
    });
    game.execute({ type: "dev.setStat", actor, attribute: "technique", value: 9 });
    const result = game.execute({ type: "disarm", actor, target: { x: 1, y: 0 } });
    if (result.ok && result.events.some((event) => event.type === "mineDisarmed" && event.ok)) {
      taken += 1;
      expect(game.state.location.mines).toBeUndefined();
      expect(game.state.location.entities[50]?.item?.templateId).toBe("item.mine");
    }
  }
  expect(taken).toBeGreaterThan(6);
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
