import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { resolveBump } from "../sim/commands/resolve-bump";
import { chebyshevDistance, DIRECTIONS, step } from "../sim/core/geometry";
import { createRngState, Rng } from "../sim/core/rng";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { companionsOf } from "../sim/rules/party";
import { tileAt } from "../sim/rules/terrain";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v23.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const player = { actor: 1 } as const;
const wait = { ...player, type: "wait" } as const;
const legend = {
  "@": { player: true, creature: "creature.courier", tile: 0 },
  ".": { tile: 0 },
  "#": { tile: 1 },
  "+": { tile: 7 },
  v: { creature: "creature.companionFighter", tile: 0 },
  t: { creature: "creature.companionTechnician", tile: 0 },
  m: { creature: "creature.mutant", tile: 0 },
} as const;

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function fixtureGame(rows: readonly string[], seed: string, armed = false) {
  const start = asciiStart(rows, legend);
  const hero = start.location.entities[1]!;
  hero.invulnerable = true;
  if (armed) {
    hero.inventory = { items: [{ id: 40, templateId: "item.pistol", count: 1, loaded: 6 }] };
    hero.equipment = { hand: 40 };
  }
  rows
    .join("")
    .split("")
    .forEach((glyph, index) => {
      if (glyph === "+") {
        (start.location.doors ??= {})[index] = { closedTile: 7, openTile: 8, open: false };
      }
    });
  return createGame({ start, seed, content: depotContent, allowDevCommands: true });
}

function join(game: Game, target: number) {
  return run(game, { ...player, type: "dev.party", target, join: true });
}

const translator = createTranslator("ru", ruMessages, ruLexicon);

it("recruits through dialogue, swaps in a one-cell passage, and keeps following through a door", () => {
  const game = fixtureGame(["@v+........."], "corridor");
  run(game, { ...player, type: "talk", target: 2 });
  expect(
    run(game, { ...player, type: "dialogChoose", node: "invite", choice: "join" }),
  ).toContainEqual(expect.objectContaining({ type: "partyJoined" }));
  const bump = (direction: "east" | "west") =>
    resolveBump(game.state, depotContent, game.actorAt, 1, direction);
  expect(bump("east").type).toBe("swap");
  run(game, bump("east"));
  expect(game.actorAt({ x: 0, y: 0 })).toBe(2);
  expect(game.actorAt({ x: 1, y: 0 })).toBe(1);
  run(game, bump("east"));
  for (let i = 0; i < 7; i += 1) {
    run(game, bump("east"));
  }
  const hero = game.state.location.entities[1]!;
  expect(
    chebyshevDistance(hero.position!, game.state.location.entities[2]!.position!),
  ).toBeLessThanOrEqual(2);
  expect(game.state.location.doors?.[2]?.open).toBe(true);
});

it("moves both companions across normal exits without duplicates and persists the transferred identities", () => {
  const game = createDepotGame("party-travel", { allowDevCommands: true });
  run(game, { ...player, type: "dev.goto", location: "location.settlement" });
  const before = game.state.location;
  const ids = Object.values(before.entities)
    .filter(({ tag }) => tag === "settlement.vera" || tag === "settlement.ilya")
    .map(({ id }) => id);
  expect(ids).toHaveLength(2);
  ids.forEach((id) => join(game, id));
  const extra = Object.values(before.entities).find(({ brain, id }) => brain && !ids.includes(id))!;
  expect(
    game.execute({ ...player, type: "dev.party", target: extra.id, join: true }),
  ).toMatchObject({ ok: false, reason: "command.partyFull" });
  const exit = Object.values(before.exits ?? {}).find(
    (exit) => exit.destination === "location.wastes",
  )!;
  run(game, { ...player, type: "dev.teleport", to: exit.position });
  run(game, { ...player, type: "travel" });
  expect(game.state.location.id).toBe("location.wastes");
  expect(ids.map((id) => game.state.location.entities[id]?.companion?.leaderId)).toEqual([1, 1]);
  expect(ids.map((id) => game.locations.get(before.id)?.entities[id])).toEqual([
    undefined,
    undefined,
  ]);
  expect(
    new Set(ids.map((id) => JSON.stringify(game.state.location.entities[id]?.position))).size,
  ).toBe(2);
  const saved = decodeSave(encodeSave("party travel", game.snapshot()), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  expect(stateHash(loadGame(saved.value.snapshot, depotContent).state)).toBe(stateHash(game.state));
  run(game, { ...player, type: "travel" });
  expect(game.state.location.id).toBe(before.id);
  expect(companionsOf(game.state.location, 1).map(({ id }) => id)).toEqual(ids);
});

it("waits during breaks, keeps one death event, and never revives a lost companion", () => {
  const game = fixtureGame(["@vt......"], "party-final");
  join(game, 2);
  join(game, 3);
  const before = companionsOf(game.state.location, 1).map(({ position }) => position);
  run(game, { ...player, type: "dev.skipTime", ticks: 60_000 });
  expect(companionsOf(game.state.location, 1).map(({ position }) => position)).toEqual(before);
  const deaths = run(game, { ...player, type: "dev.killGroup", scope: "all" });
  expect(deaths.filter(({ type }) => type === "partyDied")).toHaveLength(2);
  const saved = decodeSave(encodeSave("after deaths", game.snapshot()), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const gameAfter = loadGame(saved.value.snapshot, depotContent);
  expect(companionsOf(gameAfter.state.location, 1)).toHaveLength(0);
  expect(gameAfter.state.location.entities[2]).toBeUndefined();
  expect(gameAfter.state.location.entities[3]).toBeUndefined();
});

it("adds recruits to older visited settlement saves just once", () => {
  const game = createDepotGame("restore-old-settlement", { allowDevCommands: true });
  run(game, { ...player, type: "dev.goto", location: "location.settlement" });
  const saved = game.snapshot();
  const world = saved.core.world!;
  const entry = world.locations["location.settlement"]!;
  if (entry.source.kind !== "map") {
    throw new Error("Expected the authored settlement");
  }
  const isRecruit = (tag: string | undefined) =>
    tag === "settlement.vera" || tag === "settlement.ilya";
  world.locations[entry.id] = {
    ...entry,
    source: {
      kind: "map",
      map: {
        ...entry.source.map,
        actors: entry.source.map.actors?.filter(({ tag }) => !isRecruit(tag)),
      },
    },
  };
  const map = saved.locations.find(({ id }) => id === entry.id)!;
  for (const { id, tag } of Object.values(map.entities)) {
    if (tag && isRecruit(tag)) {
      delete map.entities[id];
      delete world.npcs?.[tag];
    }
  }
  const upgraded = upgradeDepotSave(saved);
  const after = upgraded.locations.find(({ id }) => id === entry.id)!;
  expect(Object.values(after.entities).filter(({ tag }) => isRecruit(tag))).toHaveLength(2);
  const twice = upgradeDepotSave(upgraded).locations.find(({ id }) => id === entry.id)!;
  expect(Object.values(twice.entities).filter(({ tag }) => isRecruit(tag))).toHaveLength(2);
});

it("retreats while unarmed, shouts with a cooldown, then fights with a transferred pistol", () => {
  const fleeing = fixtureGame(["...........", "@t..m......", "..........."], "party-flee");
  join(fleeing, 2);
  const events = run(fleeing, wait);
  expect(events).toContainEqual(
    expect.objectContaining({ type: "partySpeech", actor: 2, textKey: "speech.party.techFlee" }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({ type: "noiseEmitted", actor: 2, kind: "shout" }),
  );
  for (let i = 0; i < 3; i += 1) {
    expect(
      run(fleeing, wait).some(
        (event) => event.type === "partySpeech" && event.textKey === "speech.party.techFlee",
      ),
    ).toBe(false);
  }

  const armed = fixtureGame(["@t...m......", "............"], "party-give", true);
  join(armed, 2);
  const duplicate = {
    ...player,
    type: "transferItems",
    target: 2,
    buy: [],
    sell: [
      { item: 40, count: 1 },
      { item: 40, count: 1 },
    ],
  } as const;
  const before = stateHash(armed.state);
  expect(armed.execute(duplicate).ok).toBe(false);
  expect(stateHash(armed.state)).toBe(before);
  run(armed, { ...duplicate, sell: [{ item: 40, count: 1 }] });
  expect(armed.state.location.entities[1]?.equipment?.hand).toBeUndefined();
  const battle = Array.from({ length: 8 }, () => run(armed, wait)).flat();
  expect(battle).toContainEqual(expect.objectContaining({ type: "shotFired", actor: 2 }));
});

it("does not fire through the courier and gives the courier XP for the companion's kill", () => {
  const blocked = fixtureGame(["v@.....m....."], "party-block");
  join(blocked, 2);
  for (let i = 0; i < 5; i += 1) {
    expect(run(blocked, wait).some(({ type, actor }) => type === "shotFired" && actor === 2)).toBe(
      false,
    );
  }
  const free = fixtureGame(["@v..m......."], "party-kill");
  join(free, 2);
  run(free, { ...player, type: "dev.setHealth", target: 3, hp: 1 });
  const events = Array.from({ length: 7 }, () => run(free, wait)).flat();
  expect(events).toContainEqual(
    expect.objectContaining({ type: "actorDied", actor: 3, killer: 2, creditedTo: 1 }),
  );
  expect(free.state.location.entities[1]?.progression?.xp).toBeGreaterThan(0);
});

it.each(["item.ammo", "item.sawnOff"] as const)(
  "takes nearby %s on demand in a fight and leaves other supplies for the courier",
  (supply) => {
    const make = (seed: string) => {
      const start = asciiStart(["@v......m....", "............."], legend);
      const hero = start.location.entities[1]!;
      hero.invulnerable = true;
      const vera = start.location.entities[2]!;
      vera.inventory = { items: [{ id: 10, templateId: "item.pistol", count: 1, loaded: 0 }] };
      vera.equipment = { hand: 10 };
      vera.companion = { leaderId: 1 };
      start.location.entities[3]!.actor!.nextActAt = 10_000;
      start.location.entities[11] = {
        id: 11,
        position: { x: 1, y: 1 },
        item:
          supply === "item.ammo"
            ? { id: 11, templateId: supply, count: 20 }
            : { id: 11, templateId: supply, count: 1, loaded: 2 },
      };
      start.location.entities[12] = {
        id: 12,
        position: { x: 1, y: 0 },
        item: { id: 12, templateId: "item.jacket", count: 1 },
      };
      return createGame({ start, seed, content: depotContent, allowDevCommands: true });
    };
    const record = recordGame(make("resupply"));
    const events = Array.from({ length: 12 }, () => run(record.game, wait)).flat();
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "itemPickedUp",
        actor: 2,
        item: supply,
        count: supply === "item.ammo" ? 6 : 1,
      }),
    );
    expect(events).toContainEqual(expect.objectContaining({ type: "shotFired", actor: 2 }));
    const { location } = record.game.state;
    if (supply === "item.ammo") {
      expect(location.entities[11]?.item?.count).toBe(14);
    }
    expect(location.entities[12]?.item?.templateId).toBe("item.jacket");
    expect(replayScenario(make, record.replay()).hash).toBe(stateHash(record.game.state));
    const save = decodeSave(encodeSave("resupply", record.game.snapshot()), depotContent);
    expect(save.ok).toBe(true);
    if (save.ok) {
      expect(loadGame(save.value.snapshot, depotContent).snapshot()).toEqual(
        record.game.snapshot(),
      );
    }
  },
);

it("keeps floor gear untouched in peace and equips armor the courier hands over", () => {
  const start = asciiStart(["@v......"], legend);
  start.location.entities[2]!.companion = { leaderId: 1 };
  start.location.entities[1]!.inventory = {
    items: [{ id: 10, templateId: "item.jacket", count: 1 }],
  };
  start.location.entities[11] = {
    id: 11,
    position: { x: 1, y: 0 },
    item: { id: 11, templateId: "item.sawnOff", count: 1, loaded: 2 },
  };
  const game = createGame({ start, seed: "shared-armor", content: depotContent });
  expect(run(game, wait).some(({ type }) => type === "itemPickedUp")).toBe(false);
  run(game, {
    type: "transferItems",
    actor: 1,
    target: 2,
    buy: [],
    sell: [{ item: 10, count: 1 }],
  });
  run(game, wait);
  expect(game.state.location.entities[2]?.equipment?.body).toBe(10);
  expect(game.state.location.entities[11]?.item?.templateId).toBe("item.sawnOff");
});

it("counts damaging friendly fire and drops the companion on the third hit", () => {
  const game = fixtureGame(["@v........."], "party-friendly-fire", true);
  join(game, 2);
  const events = [];
  let hitCount = 0;
  for (let i = 0; i < 6 && hitCount < 3; i += 1) {
    run(game, { ...player, type: "dev.setHealth", target: 2, hp: 30 });
    const shot = run(game, { ...player, type: "fire", target: 2 });
    hitCount += shot.filter(
      (event) => event.type === "damageTaken" && event.amount > 0 && event.target.id === 2,
    ).length;
    events.push(...shot);
  }
  expect(hitCount).toBe(3);
  expect(game.state.location.entities[2]?.companion).toBeUndefined();
  expect(events).toContainEqual(expect.objectContaining({ type: "partyBetrayed" }));
  expect(game.execute({ ...player, type: "dev.party", target: 2, join: true })).toMatchObject({
    ok: false,
    reason: "command.companionRefuses",
  });
});

it("replays a long random walk with two followers and never takes away a passable movement", () => {
  const make = (seed: string) =>
    fixtureGame(
      [
        "####.######",
        "#vt.......#",
        "#..@......#",
        "####.######",
        "####+######",
        "#.........#",
        "#.........#",
        "###########",
      ],
      seed,
    );
  const seed = "party-corridors";
  const game = make(seed);
  const commands: Command[] = [];
  for (const target of [2, 3]) {
    const command = { ...player, type: "dev.party", target, join: true } as const;
    run(game, command);
    commands.push(command);
  }
  const rng = new Rng(createRngState(seed));
  for (let i = 0; i < 250; i += 1) {
    const from = game.state.location.entities[1]!.position!;
    const choices = DIRECTIONS.filter((direction) => {
      const to = step(from, direction);
      return (
        tileAt(depotContent, game.state.location, to)?.passable ||
        resolveBump(game.state, depotContent, game.actorAt, 1, direction).type === "openDoor"
      );
    });
    expect(choices.length).toBeGreaterThan(0);
    const command = resolveBump(game.state, depotContent, game.actorAt, 1, rng.pick(choices));
    run(game, command);
    commands.push(command);
    if (command.type === "talk") {
      const aside = { ...player, type: "dialogChoose", node: "main", choice: "aside" } as const;
      run(game, aside);
      commands.push(aside);
    }
    const occupied = Object.values(game.state.location.entities).map(({ position }) =>
      JSON.stringify(position),
    );
    expect(new Set(occupied).size).toBe(3);
  }
  const replay = { version: 1, seed, commands } as const;
  expect(parseReplay(JSON.stringify(replay))).toEqual(replay);
  expect(replayScenario(make, replay).hash).toBe(stateHash(game.state));
});

it("shows the group, opens a price-free exchange, and keeps the interaction in a save", () => {
  const game = fixtureGame(["@t......"], "party-ui", true);
  join(game, 2);
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, translator));
  expect(term.toText()).toContain("Группа · Илья 23/23");
  stack.handle({ type: "talk" });
  stack.handle({ type: "selectNumber", number: 1 });
  expect(term.toText()).toContain("ПЕРЕДАЧА ВЕЩЕЙ");
  expect(term.toText()).not.toContain("Цена");
  expect(term.toText()).toMatchSnapshot();
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "commitTrade" });
  expect(term.toText()).toContain("Вещи переданы.");
  expect(decodeSave(encodeSave("exchange", game.snapshot()), depotContent)).toMatchObject({
    ok: true,
    value: { snapshot: { core: { interaction: { kind: "transfer", npcId: 2 } } } },
  });
});

it("loads a version 23 party fixture and rejects a self-appointed leader", () => {
  const decoded = decodeSave(fixture, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  expect(decoded.value.snapshot.locations[0]?.entities[2]?.companion).toMatchObject({
    leaderId: 1,
    friendlyHits: 1,
    lastSpeech: { flee: 100 },
  });
  expect(decodeSave(fixture.replace('"leaderId": 1', '"leaderId": 2'), depotContent).ok).toBe(
    false,
  );
});
