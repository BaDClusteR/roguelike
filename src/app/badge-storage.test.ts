import { scanBadge } from "../sim/rules/badge";
import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { DIRECTIONS, step, chebyshevDistance } from "../sim/core/geometry";
import { cellIndex, neighbors } from "../sim/core/grid";
import { loadGame, type Game } from "../sim/game";
import { inventoryWeight, itemsOnFloor } from "../sim/rules/items";
import { carryingCapacity } from "../sim/rules/combat";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { badgeCard } from "../ui/screens/badge-screen";
import { buildMinimap } from "../ui/minimap";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);
const actor = 1;
const level = "location.research.1";
const enter = { type: "confirm" } as const;
const esc = { type: "cancel" } as const;
const down = { type: "move", direction: "south" } as const;
function setup(count: number, others = false) {
  const base = createDepotGame("alpha", { allowDevCommands: true });
  if (others) {
    expect(base.execute({ type: "dev.goto", actor, location: "location.ship" }).ok).toBe(true);
  }
  expect(base.execute({ type: "dev.goto", actor, location: level }).ok).toBe(true);
  const save = base.snapshot();
  const map = save.locations.find((l) => l.id === level)!;
  const staff = save.core.world!.facilities!.research!.traces!.staff;
  const selected = staff
    .filter((p) => p.work.level === level)
    .slice(0, count)
    .map((p) => ({ facility: "research", id: p.id }));
  expect(selected.length).toBe(count);
  if (others) {
    selected.unshift(
      { facility: "research", id: staff.find((p) => p.work.level === "location.research.2")!.id },
      { facility: "ship", id: save.core.world!.facilities!.ship!.traces!.staff[0]!.id },
    );
  }
  map.entities[actor]!.inventory = {
    items: selected.map((ref) => ({
      templateId: "item.staffBadge",
      count: 1,
      id: save.core.nextId++,
      staff: ref,
    })),
  };
  const box = Object.values(map.entities).find((e) => e.object === "object.badgeBox")!;
  const stand = neighbors(map, box.position!).find(
    (p) =>
      !map.exits?.[cellIndex(p, map.width)] &&
      content.tiles[map.tiles[cellIndex(p, map.width)]!]?.passable &&
      !base.actorAt(p),
  )!;
  map.entities[actor]!.position = stand;
  const direction = DIRECTIONS.find((d) => chebyshevDistance(step(stand, d), box.position!) === 0)!;
  return {
    game: loadGame(save, content, { allowDevCommands: true }),
    boxId: box.id,
    bump: { type: "move", direction } as const,
  };
}
function screen(game: Game, cols = 80) {
  const term = new MemoryTerminal(cols, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  return { term, stack };
}
function reload(game: Game) {
  const result = decodeSave(encodeSave("box", game.snapshot()), content);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return loadGame(result.value.snapshot, content, { allowDevCommands: true });
}

it("browses 20 individual passes by facility and level without spending a turn", () => {
  const { game } = setup(18, true);
  const { stack, term } = screen(game);
  const hero = game.state.location.entities[actor]!;
  expect(inventoryWeight(content, hero)).toBe(100);
  stack.handle({ type: "openInventory" });
  // There is nothing else in the bag, so it opens on the passes; a click leads to the things.
  expect(term.toText()).toContain("ПРОПУСКА · 20");
  stack.handle({ type: "pointer", kind: "click", cell: { x: 4, y: 0 } });
  expect(term.toText()).toContain("Груза нет.");
  stack.handle({ type: "pointer", kind: "click", cell: { x: 14, y: 0 } });
  expect(term.toText()).toContain("▼ Исследовательский комплекс");
  expect(term.toText()).toContain("▼ Уровень 1");
  expect(term.toText()).toContain("ДОПУСК 1");
  expect(term.toText()).toMatchSnapshot("compact bundle");
  const dragFrom = { x: 37, y: 4 };
  stack.handle({ type: "pointer", kind: "move", cell: { x: 37, y: 21 }, dragFrom });
  expect(term.toText()).toContain("▶ Обломки корабля");
  stack.handle({
    type: "pointer",
    kind: "move",
    cell: { x: 37, y: 3 },
    dragFrom: { x: 37, y: 19 },
  });
  expect(term.toText()).toContain("▼ Исследовательский комплекс");
  stack.handle({ type: "pointer", kind: "wheel", cell: { x: 5, y: 5 }, delta: 1 });
  expect(term.toText()).toContain("АНТОНОВ");
  stack.handle({ type: "pointer", kind: "move", cell: { x: 5, y: 4 } });
  stack.handle({ type: "move", direction: "north" });
  stack.handle(enter);
  expect(term.toText()).toContain("▶ Уровень 2");
  expect(term.toText()).toContain("▶ Обломки корабля");
  stack.handle(down);
  stack.handle(down);
  stack.handle(enter);
  stack.handle(down);
  stack.handle(enter);
  stack.handle(down);
  expect(term.toText()).toContain("ДОПУСК 1");
  term.resize(110, 25);
  expect(term.toText()).toMatchSnapshot("expanded bundle");
  stack.handle(enter);
  expect(term.cellAt(0, 0)?.layers?.length).toBe(1);
  stack.handle(esc);
  expect(term.toText()).toContain("ПРОПУСКА · 20");
  stack.handle(esc);
  expect(term.toText()).not.toContain("ПРОПУСКА");
  expect(hero.inventory!.items.length).toBe(20);
});

it("drops the selected card and hides the page with the last one", () => {
  const { game } = setup(2);
  const { term, stack } = screen(game, 104);
  const hero = game.state.location.entities[actor]!;
  stack.handle({ type: "openInventory" });
  stack.handle(down);
  const dropped = hero.inventory!.items.find((item) =>
    term.toText().includes(badgeCard(game, content, text, item)!.number),
  )!;
  expect(dropped).toBeDefined();
  stack.handle({ type: "dropItem" });
  expect(itemsOnFloor(game.state.location, hero.position!)).toContainEqual(dropped);
  expect(term.toText()).toContain("ПРОПУСКА · 1");
  stack.handle({ type: "dropItem" });
  expect(term.toText()).not.toContain("ПРОПУСКА");
  expect(term.toText()).toContain("Груза нет.");
  expect(hero.inventory!.items).toHaveLength(0);
});

it("accepts only local badges, stores them as a batch and supports individual retrieval after a round trip", () => {
  const { game, boxId, bump } = setup(3, true);
  const { stack, term } = screen(game);
  const location = game.state.location;
  const player = location.entities[actor]!;
  const box = location.entities[boxId]!;
  const stand = { ...player.position! };
  const items = structuredClone(player.inventory!.items);
  const index = cellIndex(box.position!, location.width);
  const pixel = () =>
    buildMinimap(game.state, content, location.width, location.height).pixels[index];
  stack.handle(bump);
  expect(term.toText()).toContain("Оставить пропуска этажа (3)");
  expect(term.toText()).toMatchSnapshot("empty box");
  for (const item of items.slice(0, 2)) {
    const result = game.execute({
      type: "transferItems",
      actor,
      target: boxId,
      sell: [items[2]!, item].map((i) => ({ item: i.id, count: 1 })),
      buy: [],
    });
    expect(result).toMatchObject({ ok: false, reason: "command.tradeItem" });
  }
  expect(box.inventory!.items).toHaveLength(0);
  expect(pixel()?.labelKey).toBe("ui.box.name");
  stack.handle(enter);
  expect(player.inventory!.items).toEqual(items.slice(0, 2));
  expect(box.inventory!.items).toEqual(items.slice(2));
  expect(pixel()?.labelKey).toBe("ui.box.full");
  stack.handle(esc);
  const away = neighbors(location, stand).find(
    (p) =>
      p.x < 9 &&
      content.tiles[location.tiles[cellIndex(p, location.width)]!]?.passable &&
      !game.actorAt(p),
  )!;
  const projection = game.snapshot();
  const floor = projection.locations.find((l) => l.id === level)!;
  floor.entities[actor]!.position = away;
  const stairs = Object.entries(floor.exits!).find(([, exit]) => exit.kind === "up")!;
  floor.explored[Number(stairs[0])] = 1;
  const small = buildMinimap({ core: projection.core, location: floor }, content, 78, 44);
  const dot =
    small.pixels[
      Math.floor(box.position!.y / small.scale) * small.width +
        Math.floor(box.position!.x / small.scale)
    ];
  expect(dot).toMatchObject({ labelKey: "ui.box.full", alsoHere: "location.depot.name" });
  expect(game.execute({ actor, type: "dev.goto", location: "location.depot" }).ok).toBe(true);
  const again = reload(game);
  expect(again.execute({ actor, type: "dev.goto", location: level }).ok).toBe(true);
  expect(again.execute({ actor, type: "dev.teleport", to: stand }).ok).toBe(true);
  const next = screen(again);
  next.stack.handle({ type: "interact" });
  if (!again.state.core.interaction) {
    next.stack.handle(bump);
  }
  expect(next.term.toText()).toContain("Забрать пропуска этажа (3)");
  next.stack.handle(down);
  next.stack.handle(enter);
  expect(next.term.toText()).toContain("Бейдж ·");
  next.stack.handle(enter);
  expect(again.state.location.entities[boxId]!.inventory!.items).toEqual(items.slice(3));
  next.stack.handle(esc);
  next.stack.handle({ type: "move", direction: "north" });
  next.stack.handle(enter);
  expect(again.state.location.entities[boxId]!.inventory!.items).toHaveLength(0);
  expect(again.state.location.entities[actor]!.inventory!.items).toEqual(items);
});

it("leaves the batch intact when it is too heavy and hides an undiscovered box", () => {
  const { game, boxId, bump } = setup(3);
  const save = game.snapshot();
  const map = save.locations.find((l) => l.id === level)!;
  const player = map.entities[actor]!;
  const box = map.entities[boxId]!;
  box.inventory!.items = player.inventory!.items;
  const index = cellIndex(box.position!, map.width);
  map.explored[index] = 0;
  expect(
    buildMinimap({ core: save.core, location: map }, content, map.width, map.height).pixels[index],
  ).toBeUndefined();
  const count = Math.floor(carryingCapacity(content, player) / content.items!["item.ammo"]!.weight);
  player.inventory!.items = [{ templateId: "item.ammo", count, id: save.core.nextId++ }];
  const loaded = loadGame(save, content);
  const { stack, term } = screen(loaded);
  stack.handle(bump);
  stack.handle(enter);
  expect(term.toText()).toContain("Слишком тяжело");
  expect(loaded.state.location.entities[boxId]!.inventory!.items).toEqual(box.inventory!.items);
  expect(loaded.state.location.entities[actor]!.inventory!.items).toEqual(player.inventory!.items);
});

it.each(["alpha", "beta"])("mounts one reachable box beside each up staircase for %s", (seed) => {
  const preview = prepareDungeonPreviews(content, generatedDungeons, "lab", seed);
  for (const depth of preview.depths) {
    const floor = preview.floor(depth)!;
    const boxes = Object.values(floor.entities).filter((e) => e.object === "object.badgeBox");
    expect(boxes).toHaveLength(1);
    const up = floor.definition.exits.find((e) => e.kind === "up")!.position;
    const pos = boxes[0]!.position!;
    expect(chebyshevDistance(up, pos)).toBe(1);
    expect(floor.tiles[cellIndex(pos, floor.definition.source.width)]).toBe(
      floor.definition.source.wall,
    );
    expect(boxes[0]!.powered).toBeUndefined();
  }
});

it("orders matching names by staff number and leaves an anonymous card among the things", () => {
  const { game } = setup(2);
  const save = game.snapshot();
  const map = save.locations.find((l) => l.id === level)!;
  const inv = map.entities[actor]!.inventory!.items;
  const plan = save.core.world!.facilities!.research!.traces!;
  const [a, b] = inv.map((item) => plan.staff.find((p) => p.id === item.staff!.id)!);
  Object.assign(b!, { name: a!.name, surname: a!.surname });
  const middle = content.traces!.incident!.patronymics[0]![0]!;
  Object.assign(plan.incident!.people, {
    [a!.id]: { patronymic: middle },
    [b!.id]: { patronymic: middle },
  });
  inv.push({ id: save.core.nextId++, templateId: "item.staffBadge", count: 1 });
  const current = loadGame(save, content);
  const { term, stack } = screen(current);
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toContain("ПРОПУСКА · 2");
  expect(term.toText()).toContain("Бейдж сотрудника");
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toContain("Всего пропусков — 2");
  const cards = inv
    .slice(0, 2)
    .map((item) => badgeCard(current, content, text, item)!)
    .sort((a, b) => a.badge.number - b.badge.number);
  expect(term.toText()).toContain(cards[0]!.number);
  stack.handle(down);
  expect(term.toText()).toContain(cards[1]!.number);
});

it("keeps all floors in the tester after local originals go into the box", () => {
  const { game, boxId, bump } = setup(3, true);
  expect(
    game.execute({ type: "dev.give", actor, templateId: "item.badgeCopier", count: 1 }).ok,
  ).toBe(true);
  const device = game.state.location.entities[actor]!.inventory!.items.at(-1)!;
  expect(game.execute({ type: "copyBadges", actor, item: device.id }).ok).toBe(true);
  expect(device.badgeCopies).toHaveLength(5);
  const { stack } = screen(game);
  stack.handle(bump);
  stack.handle(enter);
  const restored = reload(game);
  expect(restored.state.location.entities[boxId]!.inventory!.items).toHaveLength(3);
  const items = restored.state.location.entities[actor]!.inventory!.items;
  expect(items).toHaveLength(3);
  const tester = items.find((i) => i.id === device.id)!;
  expect(tester).toEqual(device);
  expect(scanBadge(restored.state, content, tester, 0, 0)).toBeUndefined();
  expect(scanBadge(restored.state, content, tester, 0, 1)).toBeUndefined();
  expect(scanBadge(restored.state, content, tester, 0, 2)).toBeDefined();
});

it("copies one pass at a time from the bag, the box and the floor, and says when it is there", () => {
  const { game, boxId, bump } = setup(3);
  const give = { type: "dev.give", actor, templateId: "item.badgeCopier", count: 1 } as const;
  const { stack, term } = screen(game);
  const hero = game.state.location.entities[actor]!;
  const copies = () =>
    hero.inventory!.items.find(({ templateId }) => templateId === "item.badgeCopier")!.badgeCopies;
  const copy = { type: "inspect" } as const;

  // Without a tester nothing is offered.
  stack.handle({ type: "openInventory" });
  expect(term.toText()).not.toContain("снять копию");
  stack.handle(esc);
  expect(game.execute(give).ok).toBe(true);
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toContain("X — копия");
  expect(term.toText()).toContain("Esc — закрыть");
  stack.handle(copy);
  expect(copies()).toHaveLength(1);
  expect(term.toText()).toContain("Копия снята.");
  expect(term.toText()).toContain("✓");
  expect(term.toText()).not.toContain("снять копию");
  // The same key does nothing more with the pass that is copied already.
  stack.handle(copy);
  expect(copies()).toHaveLength(1);
  stack.handle(esc);
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "switchPanel" });
  stack.handle(enter);
  expect(term.toText()).toContain("Копия уже есть в тестере.");
  stack.handle(esc);
  stack.handle(esc);

  // In the box the pass stays where it is, and no time passes.
  stack.handle(bump);
  stack.handle(enter);
  stack.handle(enter);
  expect(game.state.location.entities[boxId]!.inventory!.items).toHaveLength(3);
  const start = game.state.core.time;
  // The pass itself lies under the lists, there is nothing to open.
  expect(term.toText()).not.toContain("осмотреть");
  for (let i = 0; i < 2 && term.toText().includes("Копия уже есть"); i += 1) {
    stack.handle(down);
  }
  expect(term.toText()).toContain("X — снять копию");
  expect(term.toText()).toContain("таб. №");
  expect(term.toText()).toMatchSnapshot("copying in the box");
  stack.handle(copy);
  expect(term.toText()).toContain("Копия снята.");
  expect(copies()).toHaveLength(2);
  expect(game.state.core.time).toBe(start);
  expect(game.state.core.interaction).toBeDefined();
  expect(game.state.location.entities[boxId]!.inventory!.items).toHaveLength(3);
  stack.handle(esc);
  stack.handle(esc);

  // A pass out of reach cannot be copied, one on the floor under the feet can.
  const box = game.state.location.entities[boxId]!.inventory!.items;
  const device = hero.inventory!.items[0]!.id;
  const last = box.find(({ staff }) => !copies()!.some(({ id }) => id === staff!.id))!;
  expect(game.execute({ type: "copyBadges", actor, item: device, badge: last.id })).toMatchObject({
    ok: false,
    reason: "command.noBadges",
  });
});

it("copies a pass from under the feet with one key and then looks around with it again", () => {
  const { game } = setup(1);
  const { stack, term } = screen(game);
  const hero = game.state.location.entities[actor]!;
  const pass = hero.inventory!.items[0]!.id;
  expect(game.execute({ type: "drop", actor, item: pass }).ok).toBe(true);
  stack.requestRender();
  expect(term.toText()).not.toContain("снять копию");
  expect(
    game.execute({ type: "dev.give", actor, templateId: "item.badgeCopier", count: 1 }).ok,
  ).toBe(true);
  stack.requestRender();
  expect(term.toText()).toContain("X — снять копию с пропуска");
  const start = game.state.core.time;
  stack.handle({ type: "inspect" });
  const tester = hero.inventory!.items.find(({ templateId }) => templateId === "item.badgeCopier")!;
  expect(tester.badgeCopies).toHaveLength(1);
  expect(game.state.core.time).toBeGreaterThan(start);
  expect(itemsOnFloor(game.state.location, hero.position!).map(({ id }) => id)).toContain(pass);
  expect(term.toText()).not.toContain("снять копию");
  // Now the key looks around, as everywhere else.
  stack.handle({ type: "inspect" });
  stack.handle(down);
  expect(game.state.location.entities[actor]!.position).toEqual(hero.position);
});
