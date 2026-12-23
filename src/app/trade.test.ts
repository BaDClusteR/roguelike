import { findLine } from "../sim/dialog/steps";
import tradeFixture from "../sim/save/examples/v7.json?raw";
import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { trade } from "../content/trade";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { neighbors } from "../sim/core/grid";
import { tileAt } from "../sim/rules/terrain";
import type { Game } from "../sim/game";
import { loadGame } from "../sim/game";
import { areHostile } from "../sim/rules/relations";
import { ammoAvailable } from "../sim/rules/items";
import { prices } from "../sim/rules/trade";
import { decodeSave, encodeSave } from "../sim/save/codec";
import type { ItemTemplateId } from "../sim/state/items";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import type { Baskets } from "../sim/trade/types";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createWorldScreen } from "../ui/screens/world-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import { upgradeDepotSave } from "./upgrade-depot-save";
import { createDepotGame } from "./new-game";

const hero = { actor: 1 } as const;
const text = createTranslator("ru", ruMessages, ruLexicon);
const factory = (seed = "trade") => createDepotGame(seed, { allowDevCommands: true });
const wallet = (game: Game, actor: number) =>
  ammoAvailable(game.state.location.entities[actor]!, trade.currency);
const stock = (game: Game, actor: number) =>
  game.state.location.entities[actor]?.inventory?.items.map(({ templateId, count, loaded }) => ({
    templateId,
    count,
    loaded,
  }));
const npc = (game: Game) =>
  Object.values(game.state.location.entities).find(({ merchant }) => !!merchant)!;
function item(game: Game, actor: number, templateId: ItemTemplateId): number {
  const item = game.state.location.entities[actor]?.inventory?.items.find(
    (entry) => entry.templateId === templateId,
  );
  if (!item) {
    throw new Error(`No ${templateId} in actor ${actor}'s inventory.`);
  }
  return item.id;
}
const leave = { ...hero, type: "endInteraction" } as const;
const talk = (game: Game) => ({ ...hero, type: "talk", target: npc(game).id }) as const;
const shop = { ...hero, type: "dialogChoose", node: "hello", choice: "goods" } as const;
const commit = ({ buy, sell }: Baskets) => ({ ...hero, type: "tradeCommit", buy, sell }) as const;
const cash = (count: number) => ({ ...hero, type: "dev.money", count }) as const;
const give = (templateId: ItemTemplateId, count = 1) =>
  ({ ...hero, type: "dev.give", templateId, count }) as const;
const move = { ...hero, type: "dev.teleport", to: { x: 25, y: 16 } } as const;
const daylight = { ...hero, type: "dev.setTime", minute: 8 * 60 } as const;
const counter = { ...hero, type: "dev.teleport", to: { x: 23, y: 10 } } as const;
const goto = { ...hero, type: "dev.goto", location: "location.settlement" } as const;

function apply(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(`${JSON.stringify(command)}: ${result.reason}`);
  }
  return result.events;
}

function open(game: Game) {
  apply(game, talk(game));
  apply(game, shop);
  expect(game.state.core.interaction).toEqual({ kind: "trade", merchantId: npc(game).id });
}

it("says a short line over the guard on bump, never the same twice in a row", () => {
  const recording = recordGame(factory("guard-conversation"));
  const game = recording.game;
  const guard = (current: Game) =>
    Object.values(current.state.location.entities).find(
      ({ position, templateId }) => position?.y === 17 && templateId === "creature.settlementGuard",
    )!;
  const prefix = [goto, { ...hero, type: "dev.teleport", to: { x: 28, y: 17 } }] as const;
  for (const command of prefix) {
    apply(game, command);
  }
  const bump = { ...hero, type: "move", direction: "west" } as const;
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle(bump);
  expect(game.state.core.interaction).toBeUndefined();
  const said = () => guard(game).lastBark;
  const first = said();
  expect(first).toBeDefined();
  const group = depotContent.dialogs["dialog.tradeGuard"];
  const words = text.t(findLine(group, first!)!.textKey);
  expect(term.toText()).toContain(words.split(" ")[0]);
  // The same words never come twice in a row.
  for (let turn = 0; turn < 12; turn += 1) {
    const before = said();
    stack.handle(bump);
    expect(said()).not.toBe(before);
  }
  const saved = decodeSave(encodeSave("guard", game.snapshot()), depotContent);
  expect(saved.ok).toBe(true);
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("maintains a spread at every reputation and improves both sides of the quote with reputation", () => {
  for (const spec of Object.values(trade.merchants)) {
    for (const template of Object.values(depotContent.items)) {
      if (!("value" in template)) {
        continue;
      }
      let last = prices(template.value, spec, -100);
      for (let rep = -100; rep <= 100; rep += 1) {
        const current = prices(template.value, spec, rep);
        expect(current.buy).toBeGreaterThan(current.sell);
        expect(current.buy).toBeLessThanOrEqual(last.buy);
        expect(current.sell).toBeGreaterThanOrEqual(last.sell);
        last = current;
      }
    }
  }
});

it("moves goods and net money atomically and reproduces exact inventories in replay", () => {
  const recording = recordGame(factory("trade-replay"));
  const game = recording.game;
  const commands: Command[] = [];
  function play(command: Command) {
    commands.push(command);
    return apply(game, command);
  }
  for (const command of [goto, daylight, counter, cash(50), give("item.pipe")] as const) {
    play(command);
  }
  play(talk(game));
  play(shop);
  const merchant = npc(game).id;
  const ammo = item(game, merchant, "item.ammo");
  const pipe = item(game, 1, "item.pipe");
  const funds = wallet(game, 1) + wallet(game, merchant);
  const stockBefore = ammoAvailable(npc(game), "item.ammo");
  const events = play(
    commit({ buy: [{ item: ammo, count: 2 }], sell: [{ item: pipe, count: 1 }] }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({ type: "tradeCompleted", cost: 36, proceeds: 6 }),
  );
  expect(wallet(game, 1)).toBe(20);
  expect(wallet(game, 1) + wallet(game, merchant)).toBe(funds);
  expect(ammoAvailable(game.state.location.entities[1]!, "item.ammo")).toBe(2);
  expect(ammoAvailable(npc(game), "item.ammo")).toBe(stockBefore - 2);
  expect(item(game, merchant, "item.pipe")).toBe(pipe);
  play(leave);
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay?.commands).toEqual(commands);
  expect(replayScenario(factory, replay!).hash).toBe(stateHash(game.state));
});

it("does not change a thing when either wallet, an item, or carry capacity fails", () => {
  const game = factory("trade-rejections");
  apply(game, goto);
  apply(game, daylight);
  apply(game, counter);
  apply(game, give("item.rocketLauncher", 4));
  open(game);
  let before = game.snapshot();
  const merchant = npc(game).id;
  const ammo = item(game, merchant, "item.ammo");
  const launcher = item(game, 1, "item.rocketLauncher");
  for (const [transaction, reason] of [
    [commit({ buy: [{ item: ammo, count: 1 }], sell: [] }), "command.tradePlayerFunds"],
    [commit({ buy: [], sell: [{ item: launcher, count: 1 }] }), "command.tradeMerchantFunds"],
    [commit({ buy: [{ item: ammo, count: 999 }], sell: [] }), "command.tradeItem"],
    [
      commit({
        buy: [
          { item: ammo, count: 1 },
          { item: ammo, count: 1 },
        ],
        sell: [],
      }),
      "command.tradeItem",
    ],
    [{ ...hero, type: "wait" }, "command.interactionActive"],
  ] as const) {
    expect(game.execute(transaction)).toMatchObject({ ok: false, reason });
    expect(game.snapshot()).toEqual(before);
  }
  apply(game, leave);
  apply(game, cash(1000));
  apply(game, give("item.pipe"));
  open(game);
  before = game.snapshot();
  expect(
    game.execute(
      commit({ buy: [{ item: item(game, merchant, "item.pistol"), count: 1 }], sell: [] }),
    ),
  ).toMatchObject({ ok: false, reason: "command.tooHeavy" });
  expect(game.snapshot()).toEqual(before);
});

it(
  "excludes equipped items and preserves sold inventory until the next period regardless of RNG use",
  { tags: "slow" },
  () => {
    const a = factory("trade-stock");
    const b = factory("trade-stock");
    for (const game of [a, b]) {
      apply(game, goto);
      apply(game, daylight);
      apply(game, counter);
    }
    const id = npc(a).id;
    apply(a, give("item.pipe"));
    apply(a, { ...hero, type: "equip", item: item(a, 1, "item.pipe"), slot: "hand" });
    open(a);
    const pipe = item(a, 1, "item.pipe");
    expect(a.execute(commit({ buy: [], sell: [{ item: pipe, count: 1 }] }))).toMatchObject({
      ok: false,
      reason: "command.tradeItem",
    });
    apply(a, leave);
    apply(a, { ...hero, type: "unequip", slot: "hand" });
    open(a);
    apply(a, commit({ buy: [], sell: [{ item: pipe, count: 1 }] }));
    apply(a, leave);
    open(a);
    expect(item(a, id, "item.pipe")).toBe(pipe);
    apply(a, leave);
    for (const game of [a, b]) {
      apply(game, {
        ...hero,
        type: "dev.advanceTime",
        ticks: trade.merchants["merchant.settlement"].period,
      });
      const random = [...game.state.core.rng];
      open(game);
      expect(game.state.core.rng).toEqual(random);
    }
    expect(wallet(a, id)).toBe(50);
    expect(stock(a, id)).toEqual(stock(b, id));
    expect(stock(a, id)?.map(({ templateId }) => templateId)).not.toContain("item.pipe");
  },
);

it("refuses a trade at low reputation while keeping the NPC available for dialogue", () => {
  const game = factory();
  apply(game, goto);
  apply(game, daylight);
  apply(game, counter);
  apply(game, { ...hero, type: "dev.reputation", faction: "faction.settlers", value: -10 });
  apply(game, talk(game));
  expect(game.state.core.interaction).toMatchObject({ kind: "dialog", nodeId: "refuse" });
  expect(game.execute(shop)).toMatchObject({
    ok: false,
    reason: "command.dialogChoiceUnavailable",
  });
});

it("restores an open shop and snapshots both baskets, the balances and a rejected deal", () => {
  const game = factory("trade-ui");
  apply(game, goto);
  apply(game, daylight);
  apply(game, counter);
  apply(game, cash(25));
  apply(game, give("item.pipe", 2));
  open(game);
  const data = decodeSave(encodeSave("shop", game.snapshot()), depotContent);
  if (!data.ok) {
    throw new Error(data.reason);
  }
  const restored = loadGame(data.value.snapshot, depotContent);
  expect(restored.snapshot()).toEqual(game.snapshot());
  const term = new MemoryTerminal(80, 18);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, restored, depotContent, text));
  const headings = term.toText().split("\n")[2]!;
  expect(headings.slice(0, 40)).toContain("ТОВАРЫ");
  expect(headings.slice(40)).toContain("ВАШИ ВЕЩИ");
  expect(term.toText()).toMatchSnapshot("empty");
  // The bar moves the list under the mouse and leaves the chosen thing alone.
  const line = term.toText().split("\n");
  const end = line.findIndex((row) => row[39] === "↓" || row.includes("↓"));
  const down = { x: line[end]!.indexOf("↓"), y: end };
  const before = line[end - 1];
  stack.handle({ type: "pointer", kind: "click", cell: down });
  expect(term.toText().split("\n")[end - 1]).not.toBe(before);
  expect(term.toText()).toContain("Нож  ближнее оружие");
  const selected = () =>
    term
      .toText()
      .split("\n")
      .find((line) => line.includes("›"));
  expect(selected()).toContain("› Нож");
  stack.handle({ type: "panCamera", direction: "north" });
  expect(selected()).toContain("› Набор для чистки");
  stack.handle({ type: "panCamera", direction: "south" });
  expect(selected()).toContain("› Нож");
  stack.handle({ type: "panCamera", direction: "south" });
  expect(selected()).toContain("› Патрон");
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toMatchSnapshot("money to receive");
  stack.handle({ type: "move", direction: "west" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toMatchSnapshot("money to pay");
  const ammoRow = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("› Патрон"));
  stack.handle({ type: "pointer", kind: "click", cell: { x: 5, y: ammoRow } });
  expect(term.toText()).toMatchSnapshot("cannot afford");
  stack.handle({ type: "dropItem" });
  stack.handle({ type: "aimShot" });
  expect(term.toText()).toContain("Сделка проведена");
  expect(restored.state.core.interaction?.kind).toBe("trade");
  stack.handle({ type: "cancel" });
  expect(restored.state.core.interaction).toBeUndefined();
});

it("drops the entire merchant inventory as loot and costs faction reputation", () => {
  const game = factory("dead-merchant");
  apply(game, goto);
  apply(game, move);
  apply(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  const { id, inventory } = npc(game);
  const stock = inventory!.items.map(({ id, templateId, count }) => ({ id, templateId, count }));
  expect(stock.map(({ templateId }) => templateId)).toContain("item.medkit");
  expect(stock).toContainEqual(expect.objectContaining({ templateId: "item.token", count: 50 }));
  apply(game, { ...hero, type: "dev.setHealth", target: id, hp: 1 });
  for (let count = 0; count < 8 && game.state.location.entities[id]; count += 1) {
    apply(game, { ...hero, type: "attack", target: id });
  }
  expect(game.state.location.entities[id]).toBeUndefined();
  expect(game.state.core.factions?.["faction.settlers"]).toBeLessThanOrEqual(-60);
  for (const item of stock) {
    expect(game.state.location.entities[item.id]?.item).toMatchObject(item);
  }
});

it("has heavily armed local guards intervene even while settlement reputation is high", () => {
  const game = factory("guards-at-the-shop");
  apply(game, goto);
  apply(game, move);
  apply(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  apply(game, { ...hero, type: "dev.reputation", faction: "faction.settlers", value: 100 });
  const attacker = game.state.location.entities[1]!;
  const guards = Object.values(game.state.location.entities).filter(
    ({ templateId }) => templateId === "creature.settlementGuard",
  );
  expect(guards).toHaveLength(2);
  for (const guard of guards) {
    expect(guard.health?.hp).toBe(150);
    expect(guard.faction).toBe(npc(game).faction);
    expect(guard.inventory?.items).toContainEqual(
      expect.objectContaining({ templateId: "item.sawnOff", loaded: 2 }),
    );
    expect(areHostile(depotContent, guard, attacker, game.state.core)).toBe(false);
  }
  const events = [...apply(game, { ...hero, type: "attack", target: npc(game).id })];
  expect(game.state.core.factions?.["faction.settlers"]).toBeGreaterThan(0);
  for (const guard of guards) {
    expect(guard.hostileTo).toContain(1);
    expect(areHostile(depotContent, guard, attacker, game.state.core)).toBe(true);
  }
  for (let i = 0; i < 3; i += 1) {
    events.push(...apply(game, { ...hero, type: "wait" }));
  }
  expect(events).toContainEqual(
    expect.objectContaining({ type: "shotFired", actor: guards[0]!.id }),
  );
});

it("uses the scrapyard group's standing for the shop and retaliation", () => {
  const game = factory("independent-scrappers");
  apply(game, { ...hero, type: "dev.goto", location: "location.wastes" });
  apply(game, { ...hero, type: "dev.teleport", to: { x: 8, y: 17 } });
  apply(game, { ...hero, type: "dev.reputation", faction: "faction.settlers", value: -10 });
  apply(game, talk(game));
  expect(game.state.core.interaction).toMatchObject({ kind: "dialog", nodeId: "hello" });
  apply(game, leave);
  apply(game, { ...hero, type: "dev.reputation", faction: "faction.scrappers", value: -10 });
  apply(game, talk(game));
  expect(game.state.core.interaction).toMatchObject({ kind: "dialog", nodeId: "refuse" });
  apply(game, leave);
  apply(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  apply(game, { ...hero, type: "attack", target: npc(game).id });
  expect(game.state.core.factions?.["faction.scrappers"]).toBeLessThanOrEqual(-40);
  expect(game.state.core.factions?.["faction.settlers"]).toBe(-10);
  const guards = Object.values(game.state.location.entities).filter(
    ({ templateId }) => templateId === "creature.scrapGuard",
  );
  expect(guards).toHaveLength(2);
  expect(
    guards.every((guard) => guard.faction === "faction.scrappers" && guard.hostileTo?.includes(1)),
  ).toBe(true);
});

it("loads an open version-seven shop from a portable fixture", () => {
  const saved = decodeSave(tradeFixture, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const game = loadGame(saved.value.snapshot, depotContent);
  expect(game.state.core.interaction).toEqual({ kind: "trade", merchantId: 2 });
  expect(wallet(game, 2)).toBe(50);
  expect(game.state.location.entities[2]?.merchant?.stockedPeriod).toBe(0);
  const invalid = tradeFixture.replace('"merchantId": 2', '"merchantId": 1');
  expect(decodeSave(invalid, depotContent)).toEqual({ ok: false, reason: "save.invalid" });
});

it("adds the shopkeepers to previously generated maps without resetting explored terrain", () => {
  const game = factory("older-visit");
  apply(game, goto);
  apply(game, daylight);
  const snapshot = game.snapshot();
  const world = snapshot.core.world!;
  const definition = world.locations["location.settlement"]!;
  if (definition.source.kind !== "map") {
    throw new Error("Expected an authored settlement.");
  }
  const map = snapshot.locations.find(({ id }) => id === definition.id)!;
  for (const entity of Object.values(map.entities)) {
    if (entity.templateId === "creature.merchant" || entity.templateId === "creature.medic") {
      if (entity.templateId === "creature.merchant") {
        map.entities[entity.id] = {
          ...entity,
          templateId: "creature.settler",
          talker: undefined,
          merchant: undefined,
        };
      } else {
        delete map.entities[entity.id];
      }
    }
  }
  world.locations[definition.id] = {
    ...definition,
    source: {
      kind: "map",
      map: {
        ...definition.source.map,
        actors: definition.source.map.actors
          ?.filter(({ id }) => id !== 3)
          .map((actor) => (actor.id < 3 ? { ...actor, templateId: "creature.settler" } : actor)),
      },
    },
  };
  const updated = upgradeDepotSave(snapshot);
  expect(upgradeDepotSave(updated)).toBe(updated);
  const restored = loadGame(updated, depotContent, { allowDevCommands: true });
  expect(restored.state.location.explored).toEqual(map.explored);
  expect(restored.state.location.tiles).toEqual(map.tiles);
  expect(Object.keys(restored.state.location.entities).length).toBe(
    Object.keys(map.entities).length + 2,
  );
  const trader = npc(restored);
  const adjacent = neighbors(restored.state.location, trader.position!).find(
    (point) =>
      tileAt(depotContent, restored.state.location, point)?.passable &&
      restored.actorAt(point) === undefined,
  )!;
  apply(restored, { ...hero, type: "dev.teleport", to: adjacent });
  open(restored);
});

it("restocks on re-entry without having to talk to the trader", () => {
  const game = factory("trade-entry");
  apply(game, goto);
  apply(game, daylight);
  apply(game, counter);
  apply(game, cash(50));
  open(game);
  const merchant = npc(game).id;
  apply(game, commit({ buy: [{ item: item(game, merchant, "item.ammo"), count: 1 }], sell: [] }));
  expect(wallet(game, merchant)).toBe(68);
  apply(game, leave);
  apply(game, { ...hero, type: "dev.goto", location: "location.depot" });
  apply(game, { ...hero, type: "dev.killGroup", scope: "all" });
  apply(game, {
    ...hero,
    type: "dev.advanceTime",
    ticks: trade.merchants["merchant.settlement"].period,
  });
  expect(apply(game, goto)).toContainEqual(
    expect.objectContaining({ type: "merchantRestocked", actor: merchant }),
  );
  expect(wallet(game, merchant)).toBe(50);
});

it("updates a visited wasteland shop with two armed guards without repopulating them later", () => {
  const game = factory("old-wasteland-guards");
  apply(game, { ...hero, type: "dev.goto", location: "location.wastes" });
  const snapshot = game.snapshot();
  const id = "location.wastes";
  const world = snapshot.core.world!;
  const entry = world.locations[id]!;
  const map = snapshot.locations.find((entry) => entry.id === id)!;
  if (entry.source.kind !== "map") {
    throw new Error("Expected an authored wasteland.");
  }
  for (const npc of Object.values(map.entities)) {
    if (npc.templateId === "creature.scrapGuard") {
      delete map.entities[npc.id];
    } else if (npc.templateId === "creature.scrapBuyer") {
      npc.faction = "faction.settlers";
    }
  }
  world.locations[id] = {
    ...entry,
    source: {
      ...entry.source,
      map: {
        ...entry.source.map,
        actors: entry.source.map.actors?.filter(
          ({ templateId }) => templateId !== "creature.scrapGuard",
        ),
      },
    },
  };
  const upgraded = upgradeDepotSave(snapshot);
  const current = upgraded.locations.find((entry) => entry.id === id)!;
  expect(
    Object.values(current.entities).find(({ templateId }) => templateId === "creature.scrapBuyer"),
  ).toMatchObject({ faction: "faction.scrappers" });
  const guards = Object.values(current.entities).filter(
    ({ templateId }) => templateId === "creature.scrapGuard",
  );
  expect(guards).toHaveLength(2);
  expect(guards[0]?.inventory?.items).toContainEqual(
    expect.objectContaining({ templateId: "item.sawnOff", loaded: 2 }),
  );
  expect(guards[0]?.inventory?.items[0]?.id).not.toBe(guards[1]?.inventory?.items[0]?.id);
  expect(current.explored).toEqual(map.explored);
  delete current.entities[guards[0]!.id];
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
  expect(decodeSave(encodeSave("updated wasteland", upgraded), depotContent).ok).toBe(true);
});
