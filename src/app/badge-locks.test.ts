import { expect, it } from "vitest";
import type { ContentRegistry } from "../sim/templates";
import { depotContent } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { inspectFloor, dungeonLinks } from "../dev/dungeon-inspection";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createDepotGame } from "./new-game";
import { parseReplay, recordGame } from "../dev/replay";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { cellIndex, cellPoint, neighbors } from "../sim/core/grid";
import { loadGame, type Game } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v43.json?raw";
import testerFixture from "../sim/save/examples/v44.json?raw";
import memoryFixture from "../sim/save/examples/v46.json?raw";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { reachableCells } from "../sim/world/generators/sections";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import type { AnimateTerminalText } from "../ui/screens/terminal-screen";
import { localBadge } from "../sim/rules/badge";

const content: ContentRegistry = depotContent;
const text = createTranslator("ru", ruMessages, ruLexicon);
const target = { x: 2, y: 1 };
const open = { type: "openDoor", actor: 1, target } as const;
function load(raw = fixture) {
  const result = decodeSave(raw, content);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return loadGame(result.value.snapshot, content);
}
function fullDeck() {
  const snapshot = load().snapshot();
  const plan = snapshot.core.world!.facilities!.ship!.traces!;
  const person = plan.staff[0]!;
  const people = Array.from({ length: 20 }, (_, i) => ({
    ...person,
    id: "test-" + i,
    surname: i === 0 ? "trace.surname.volkov" : i === 19 ? "trace.surname.rybin" : person.surname,
    work: { ...person.work, room: i >= 14 ? 0 : 1 },
  }));
  Object.assign(plan, { staff: people });
  const inv = snapshot.locations[0]!.entities[1]!.inventory!;
  inv.items = people.map(({ id }, i) => ({
    id: i + 4,
    staff: { facility: "ship", id },
    templateId: "item.staffBadge",
    count: 1,
    ...(i === 1 && { charred: true as const }),
  }));
  snapshot.core.nextId = 24;
  return load(encodeSave("reader", snapshot));
}
function inspect(game: Game, width = 80, animate?: AnimateTerminalText) {
  const term = new MemoryTerminal(width, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text, { animateTerminalText: animate }));
  return { stack, term };
}

it("requires an owned badge, respects power and accepts a protected burnt code", () => {
  const game = load();
  expect(game.execute(open)).toMatchObject({ ok: false, reason: "command.doorLocked" });
  expect(game.execute({ ...open, badge: 999 })).toMatchObject({ ok: false });
  const snapshot = game.snapshot();
  snapshot.locations[0]!.doors![9]!.powered = { circuit: "deck" };
  snapshot.locations[0]!.power!.deck = false;
  const offline = loadGame(snapshot, content);
  expect(offline.execute({ ...open, badge: 4 })).toMatchObject({
    ok: false,
    reason: "command.noPower",
  });
  expect(game.execute({ ...open, badge: 4 }).ok).toBe(true);
  expect(game.state.location.doors![9]!.open).toBe(true);
  expect(game.state.location.doors![9]!.badgeLock).toBeUndefined();
  expect(load(encodeSave("open", game.snapshot())).state.location.doors![9]!.open).toBe(true);
  expect(
    decodeSave(
      fixture.replace(/"badgeLock":\s*\{\s*"room": 0/u, '"badgeLock": { "room": 99'),
      content,
    ).ok,
  ).toBe(false);
});

it.each([80, 104])("scrolls both lists and docks the selected badge at %i columns", (width) => {
  const game = fullDeck();
  let paint: Parameters<AnimateTerminalText>[1] | undefined;
  const { stack, term } = inspect(game, width, (_, frame) => {
    paint = frame;
    return () => {
      paint = undefined;
    };
  });
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("@"));
  const col = term.toText().split("\n")[row]!.indexOf("@");
  expect(term.cellAt(col - 1, row)?.fg).toBe("badgeLock");
  const start = game.state.core.time;
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toContain("ПРОПУСКА · 20");
  expect(term.toText()).toContain("допуск: 6 чел.");
  expect(term.toText()).toContain("РЫБИН И.");
  stack.handle({ type: "switchPanel" });
  stack.handle({ type: "move", direction: "south" });
  expect(term.toText()).not.toContain("РЫБИН И.");
  stack.handle({ type: "switchPanel" });
  expect(game.state.core.time).toBe(start);
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("ЧТЕНИЕ");
  paint!(0.25);
  expect(game.state.core.time).toBe(start);
  paint!(0.5);
  stack.requestRender();
  expect(term.toText()).toMatchSnapshot("reader refusal");
  expect(term.toText()).toContain("НЕТ ДОПУСКА");
  expect(term.toText()).toContain("×");
  paint!(undefined);
  const restored = load(encodeSave("denied", game.snapshot()));
  const again = inspect(restored);
  again.stack.handle({ type: "move", direction: "west" });
  expect(again.term.toText()).toContain("×");
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  paint!(undefined);
  stack.requestRender();
  expect(term.toText()).toContain("ОШИБКА ЧТЕНИЯ");
  expect(game.state.location.doors![9]!.badgeLock!.denied).toHaveLength(1);
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "move", direction: "north" });
  expect(term.toText()).toContain("20 / 20");
  stack.handle({ type: "move", direction: "west" });
  paint!(0.5);
  stack.requestRender();
  expect(term.toText()).toContain("ДВЕРЬ ОТКРЫТА");
  paint!(undefined);
  expect(game.state.location.doors![9]!.open).toBe(true);
  expect(term.toText()).not.toContain("ПРОПУСКНОЙ ЗАМОК");
});

it("rejects an unrelated job even when the badge names the locked room", () => {
  const snapshot = fullDeck().snapshot();
  const person = snapshot.core.world!.facilities!.ship!.traces!.staff[19]!;
  Object.assign(person, { job: "2", clearance: 1 }); // A medic assigned to the office.
  const game = load(encodeSave("office", snapshot));
  const { term, stack } = inspect(game);
  stack.handle({ type: "aimDoor" });
  expect(term.toText()).toContain("допуск: 5 чел.");
  expect(term.toText()).not.toContain("РЫБИН И.");
  stack.handle({ type: "move", direction: "north" });
  expect(term.toText()).toContain("РЫБИН И.");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("НЕТ ДОПУСКА");
  expect(game.state.location.doors![9]!.locked).toBe(true);
});

it("keeps a previously guaranteed badge usable when its job loses access", () => {
  const snapshot = load().snapshot();
  const person = snapshot.core.world!.facilities!.ship!.traces!.staff[0]!;
  Object.assign(person, { job: "2", clearance: 1 });
  const game = load(encodeSave("legacy pass", snapshot));
  const { term, stack } = inspect(game);
  stack.handle({ type: "aimDoor" });
  expect(term.toText()).toContain("допуск: 1 чел.");
  stack.handle({ type: "confirm" });
  expect(game.state.location.doors![9]!.open).toBe(true);
});

it("shows the access list even with no local badges", () => {
  const snapshot = load().snapshot();
  snapshot.locations[0]!.entities[1]!.inventory!.items = [];
  const game = loadGame(snapshot, content);
  const { stack, term } = inspect(game);
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toContain("Нет бейджей с этого этажа");
  expect(term.toText()).toContain("САВИН");
  stack.handle({ type: "confirm" });
  stack.handle({ type: "cancel" });
  expect(game.state.core.time).toBe(0);
  expect(
    localBadge(game.state, content, {
      id: 4,
      count: 1,
      templateId: "item.staffBadge",
      staff: { id: "0-0", facility: "other" },
    }),
  ).toBeUndefined();
});

it.each(["alpha", "beta", "control", "test"])(
  "puts working keys outside isolated optional rooms for %s",
  (seed) => {
    const preview = prepareDungeonPreviews(content, generatedDungeons, "lab", seed);
    for (const depth of preview.depths) {
      const floor = preview.floor(depth)!;
      const { doors, facility, definition, tiles, entities, plan, theme, route } = floor;
      const grid = definition.source;
      const locks = Object.entries(doors).filter(([, d]) => d.badgeLock);
      expect(locks.length).toBeGreaterThanOrEqual(1);
      expect(locks.length).toBeLessThanOrEqual(2);
      const objects = Object.values(entities);
      const blockers = new Set(
        objects
          .filter(
            (e) =>
              e.terminal || (e.object && content.objects?.[e.object]?.pushStrength !== undefined),
          )
          .map((e) => cellIndex(e.position!, grid.width)),
      );
      const outside = reachableCells(
        grid,
        definition.entry,
        (cell) =>
          !blockers.has(cell) &&
          (doors[cell]
            ? !doors[cell].badgeLock && doors[cell].powered?.circuit !== "main"
            : !!content.tiles[tiles[cell]!]?.passable),
      );
      const links = dungeonLinks(content, [inspectFloor(content, floor)], seed);
      for (const [at, door] of locks) {
        const room = facility!.rooms[door.badgeLock!.room]!;
        expect(room.doors).toEqual([Number(at)]);
        const openings = new Set<number>();
        for (const point of floor.graph.sections[room.id]!.cells) {
          const here = cellIndex(point, grid.width);
          if (doors[here] || !content.tiles[tiles[here]!]?.passable) {
            continue;
          }
          for (const p of neighbors(grid, point)) {
            const edge = cellIndex(p, grid.width);
            if (
              doors[edge] ||
              (floor.graph.byCell[edge] !== room.id && content.tiles[tiles[edge]!]?.passable)
            ) {
              openings.add(edge);
            }
          }
        }
        expect([...openings]).toEqual([Number(at)]);
        expect(door.locked).toBe(true);
        expect(door.open).toBe(false);
        expect(room.cells.some((cell) => outside.has(cell))).toBe(false);
        expect(route!.roomDistance[room.id]).toBeGreaterThanOrEqual(theme.badgeLocks!.bonus);
        expect(route!.path).not.toContain(Number(at));
        const jobs = content.facilities!.find((site) => site.id === facility!.id)!.traces!.staff!;
        const eligible = plan!.traces!.staff.filter((member) => {
          const job = jobs[Number(member.job)]!;
          return (
            member.work.level === definition.id &&
            member.work.room === room.id &&
            job.title !== "trace.shift.support.cleaning" &&
            job.badgeRoles?.includes(room.role)
          );
        });
        const keys = objects.flatMap((e) =>
          (e.item ? [e.item] : (e.inventory?.items ?? []))
            .filter((item) => item.protectedBadge && eligible.some((p) => item.staff?.id === p.id))
            .map(() => cellIndex(e.position!, grid.width)),
        );
        expect(keys).toHaveLength(1);
        expect(
          links.some(
            (link) =>
              link.method === "badge" &&
              link.target.cell === Number(at) &&
              link.holder.cell === keys[0],
          ),
        ).toBe(true);
        expect(outside.has(keys[0]!)).toBe(true);
        expect(route!.distance[keys[0]!]).toBeGreaterThanOrEqual(0);
        expect(
          objects.some(
            (e) =>
              room.cells.includes(cellIndex(e.position!, grid.width)) &&
              (e.item ? [e.item] : (e.inventory?.items ?? [])).some((item) =>
                theme.badgeLocks!.rewards.includes(item.templateId),
              ),
          ),
        ).toBe(true);
      }
    }
  },
);

it("loots the protected pass, restores power and replays the scan on a generated level", () => {
  const factory = (seed: string) => createDepotGame(seed, { allowDevCommands: true });
  const recording = recordGame(factory("badge-7"));
  const { game } = recording;
  const actor = 1;
  expect(game.execute({ actor, type: "dev.goto", location: "location.research.1" }).ok).toBe(true);
  const { location, core } = game.state;
  const plan = core.world!.facilities![location.facility!.id]!.traces!;
  const [raw, door] = Object.entries(location.doors!).find(
    ([, door]) => door.badgeLock && door.powered,
  )!;
  const cell = Number(raw);
  const pos = cellPoint(cell, location.width);
  const holder = Object.values(location.entities).find((e) =>
    e.inventory?.items.some(
      (i) =>
        i.protectedBadge &&
        plan.staff.find((p) => p.id === i.staff?.id)?.work.room === door.badgeLock!.room,
    ),
  )!;
  const badge = holder.inventory!.items.find((i) => i.protectedBadge)!;
  const approach = (point: typeof pos) => {
    const to = neighbors(location, point).find(
      (p) =>
        content.tiles[location.tiles[cellIndex(p, location.width)]!]?.passable && !game.actorAt(p),
    )!;
    expect(game.execute({ actor, type: "dev.teleport", to }).ok).toBe(true);
  };
  approach(holder.position!);
  expect(game.execute({ actor, type: "interact", target: holder.id }).ok).toBe(true);
  expect(
    game.execute({
      actor,
      type: "transferItems",
      target: holder.id,
      buy: [{ item: badge.id, count: 1 }],
      sell: [],
    }).ok,
  ).toBe(true);
  expect(game.execute({ actor, type: "endInteraction" }).ok).toBe(true);
  const taken = game.state.location.entities[actor]!.inventory!.items.find(
    (i) => i.protectedBadge,
  )!;
  expect(taken.staff).toEqual(badge.staff);
  const elsewhere = plan.staff.find((p) => p.work.level !== location.id)!;
  expect(
    localBadge(game.state, content, { ...taken, staff: { ...taken.staff!, id: elsewhere.id } }),
  ).toBeUndefined();
  const box = Object.values(location.entities).find((e) => e.object === "object.badgeBox")!;
  const line = { item: taken.id, count: 1 };
  const transfer = (deposit: boolean) => {
    approach(box.position!);
    expect(game.execute({ type: "interact", actor, target: box.id }).ok).toBe(true);
    expect(
      game.execute({
        type: "transferItems",
        actor,
        target: box.id,
        buy: deposit ? [] : [line],
        sell: deposit ? [line] : [],
      }).ok,
    ).toBe(true);
    expect(game.execute({ type: "endInteraction", actor }).ok).toBe(true);
  };
  transfer(true);
  expect(box.inventory!.items).toContainEqual(taken);
  expect(game.state.location.entities[actor]!.inventory!.items).not.toContainEqual(taken);
  transfer(false);
  approach(pos);
  expect(
    game.execute({ actor, type: "dev.power", circuit: door.powered!.circuit, on: true }).ok,
  ).toBe(true);
  expect(game.state.location.doors![cell]!.locked).toBe(true);
  const command = { ...open, target: pos, badge: taken.id };
  const loaded = load(encodeSave("before scan", game.snapshot()));
  expect(loaded.execute(command).ok).toBe(true);
  expect(loaded.state.location.doors![cell]!.open).toBe(true);
  expect(game.execute(command).ok).toBe(true);
  const replay = parseReplay(JSON.stringify(recording.replay()))!;
  expect(replayScenario(factory, replay).hash).toBe(stateHash(game.state));
});

it("scrolls a wide deck one badge at a time, and scans on a second click", () => {
  const game = fullDeck();
  const { term, stack } = inspect(game, 104);
  stack.handle({ type: "aimDoor" });
  const click = (x: number, y: number) =>
    stack.handle({ type: "pointer", kind: "click", cell: { x, y } });
  expect(term.toText()).toContain("1 / 20");
  click(97, 19);
  expect(term.toText()).toContain("2 / 20");
  click(60, 5);
  expect(term.toText()).toContain("3 / 20");
  click(60, 5);
  expect(term.toText()).toContain("НЕТ ДОПУСКА");
});

const copyAll = { type: "copyBadges", actor: 1, item: 5 } as const;
const electronic = { ...open, badge: 5, copy: 0 } as const;
function withTester(base = load()) {
  const save = base.snapshot();
  save.locations[0]!.entities[1]!.inventory!.items.unshift({
    id: save.core.nextId++,
    templateId: "item.badgeCopier",
    count: 1,
  });
  return load(encodeSave("tester", save));
}

it("replays the batch, loss and recovery of a tester, and a scan without the original", () => {
  const factory = () => withTester();
  const recording = recordGame(factory());
  const { game } = recording;
  expect(game.execute(electronic).ok).toBe(false);
  expect(game.execute({ ...copyAll, item: 4 }).ok).toBe(false);
  expect(game.execute(copyAll)).toMatchObject({
    ok: true,
    events: expect.arrayContaining([
      expect.objectContaining({ type: "badgesCopied", added: 1, unreadable: 0 }),
    ]),
  });
  const after = game.snapshot();
  expect(game.execute(copyAll)).toMatchObject({ ok: false, reason: "command.badgesRecorded" });
  expect(game.snapshot()).toEqual(after);
  expect(game.execute({ ...open, badge: 4, copy: 0 }).ok).toBe(false);
  expect(game.execute({ ...electronic, copy: 1 }).ok).toBe(false);
  expect(game.execute({ type: "drop", actor: 1, item: 4 }).ok).toBe(true);
  expect(game.execute(copyAll)).toMatchObject({ ok: false, reason: "command.noBadges" });
  expect(game.execute({ type: "drop", actor: 1, item: 5 }).ok).toBe(true);
  expect(game.execute(electronic).ok).toBe(false);
  const restored = load(encodeSave("dropped", game.snapshot()));
  for (const run of [game, restored]) {
    expect(run.execute({ type: "pickUp", actor: 1, item: 5 }).ok).toBe(true);
    expect(run.execute(electronic).ok).toBe(true);
    expect(run.state.location.doors![9]!.open).toBe(true);
  }
  expect(restored.snapshot()).toEqual(game.snapshot());
  const replay = parseReplay(JSON.stringify(recording.replay()))!;
  expect(replayScenario(factory, replay).hash).toEqual(stateHash(game.state));
});

it("checks device data, power and floor generation before accepting a saved copy", () => {
  const game = load(testerFixture);
  const save = game.snapshot();
  const items = save.locations[0]!.entities[1]!.inventory!.items;
  const device = items.find((i) => i.id === 5)!;
  const copy = device.badgeCopies![0]!;
  expect(device.badgeCopies).toHaveLength(1);
  expect(load(encodeSave("device", save)).snapshot()).toEqual(save);
  device.badgeCopies = [copy, copy];
  expect(decodeSave(encodeSave("duplicate", save), content).ok).toBe(false);
  device.badgeCopies = [{ ...copy, barcode: copy.barcode.slice(1) }];
  expect(decodeSave(encodeSave("broken", save), content).ok).toBe(false);
  device.badgeCopies = [copy];
  const original = items.find((i) => i.id === 4)!;
  original.badgeCopies = [copy];
  expect(decodeSave(encodeSave("wrong item", save), content).ok).toBe(false);
  delete original.badgeCopies;
  save.core.world!.locations["location.ship"]!.revision++;
  expect(loadGame(save, content).execute(electronic).ok).toBe(false);
  const offline = game.snapshot();
  offline.locations[0]!.doors![9]!.powered = { circuit: "deck" };
  offline.locations[0]!.power!.deck = false;
  expect(loadGame(offline, content).execute(electronic)).toMatchObject({
    ok: false,
    reason: "command.noPower",
  });
  expect(game.execute(electronic).ok).toBe(true);
});

it.each([80, 104])(
  "keeps paper and electronic lists independent at %i columns, with shared denials",
  (width) => {
    const game = withTester(fullDeck());
    const { stack, term } = inspect(game, width);
    stack.handle({ type: "openInventory" });
    stack.handle({ type: "confirm" });
    expect(term.toText()).toContain("вложите пропуск");
    expect(term.toText()).toContain("ПАМЯТЬ 0000/4096");
    stack.handle({ type: "aimAttack" });
    expect(term.toText()).toContain("ЗАПИСАНО: 19   НЕ ЧИТАЕТСЯ: 1");
    expect(term.toText()).toContain("ПАМЯТЬ 0019/4096");
    if (width === 80) {
      expect(term.toText()).toMatchSnapshot("tester with copies");
    }
    const at = game.state.core.time;
    stack.handle({ type: "aimAttack" });
    expect(term.toText()).toContain("НОВЫХ КОДОВ НЕТ");
    stack.handle({ type: "cancel" });
    stack.handle({ type: "cancel" });
    stack.handle({ type: "move", direction: "west" });
    // The paper passes are in front; of the tester only the head is seen at the lower edge.
    expect(term.toText()).toContain("ПРОПУСКА · 20");
    expect(term.toText()).toContain("1 / 20");
    const header = () =>
      term
        .toText()
        .split("\n")
        .findIndex((row) => row.includes("ТЕСТЕР ПРОПУСКОВ"));
    const low = header();
    expect(low).toBeGreaterThan(18);
    expect(term.toText()).toContain("Tab тестер");
    if (width === 80) {
      expect(term.toText()).toMatchSnapshot("tester under the edge");
    }
    const north = { type: "move", direction: "north" } as const;
    const south = { type: "move", direction: "south" } as const;
    stack.handle(north);
    expect(term.toText()).toContain("20 / 20");
    stack.handle({ type: "switchPanel" });
    expect(header()).toBeLessThan(6);
    expect(term.toText()).toContain("1 / 19");
    if (width === 80) {
      expect(term.toText()).toMatchSnapshot("tester raised");
    }
    stack.handle(north);
    expect(term.toText()).toContain("19 / 19");
    stack.handle(south);
    stack.handle({ type: "pointer", kind: "wheel", cell: { x: width - 8, y: 10 }, delta: 1 });
    expect(term.toText()).toContain("2 / 19");
    // Tab goes on to the list of names and then back to the passes, which keep their place.
    stack.handle({ type: "switchPanel" });
    expect(term.toText()).toContain("Tab к пропускам");
    stack.handle({ type: "switchPanel" });
    expect(header()).toBe(low);
    expect(term.toText()).toContain("20 / 20");
    // The mouse does the same: a click on the head raises it, one on the passes hides it.
    stack.handle({ type: "pointer", kind: "click", cell: { x: width - 8, y: low } });
    expect(header()).toBeLessThan(6);
    expect(term.toText()).toContain("2 / 19");
    stack.handle({ type: "pointer", kind: "click", cell: { x: width - 8, y: 1 } });
    expect(header()).toBe(low);
    expect(game.state.core.time).toBe(at);
    expect(game.execute({ ...open, badge: 24, copy: 0 })).toMatchObject({
      ok: true,
      events: expect.arrayContaining([
        expect.objectContaining({ type: "badgeRejected", reason: "denied" }),
      ]),
    });
    expect(game.execute({ ...open, badge: 4 }).ok).toBe(true);
    expect(game.state.location.doors![9]!.badgeLock!.denied).toHaveLength(1);
    const again = inspect(load(encodeSave("denied", game.snapshot())), width);
    again.stack.handle({ type: "move", direction: "west" });
    // The refusal is marked on the paper pass and on its copy in the tester.
    expect(again.term.toText().match(/×/gu)).toHaveLength(1);
    again.stack.handle({ type: "switchPanel" });
    expect(again.term.toText()).toMatch(/ВОЛКОВ И\.И\. +0188 ×/u);
  },
);

it("animates a copy from tester memory and advances the world only once", () => {
  const game = load(testerFixture);
  expect(game.execute({ type: "drop", actor: 1, item: 4 }).ok).toBe(true);
  const before = game.state.core.time;
  let paint: Parameters<AnimateTerminalText>[1] | undefined;
  const { stack, term } = inspect(game, 80, (_, frame) => {
    paint = frame;
    return () => {};
  });
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).not.toContain("ПРОПУСКА ·");
  expect(term.toText()).toContain("1 / 1");
  expect(term.toText()).not.toContain("ГОТОВ");
  // The lamp of the tester does not blink while the lock reads.
  const led = () => term.toText().split("\n")[1]!.indexOf("●");
  const lamp = term.cellAt(led(), 1);
  expect(lamp).toMatchObject({ ch: "●", fg: "pdaGreen" });
  stack.handle({ type: "confirm" });
  paint!(0.25);
  stack.requestRender();
  expect(term.toText()).toContain("ЧТЕНИЕ…");
  expect(term.toText()).not.toContain("ПЕРЕДАЧА");
  const barcode = term
    .toText()
    .split("\n")
    .slice(16, 19)
    .map((row) => row.slice(5, 39));
  expect(barcode[0]).toMatch(/[▐▌█]/u);
  expect(new Set(barcode).size).toBe(1);
  expect(term.cellAt(led(), 1)).toEqual(lamp);
  expect(term.toText()).toMatchSnapshot("electronic scan");
  expect(game.state.core.time).toBe(before);
  paint!(0.55);
  stack.requestRender();
  expect(term.toText()).toContain("ДВЕРЬ ОТКРЫТА");
  expect(term.toText()).not.toContain("ДОСТУП РАЗРЕШЁН");
  expect(term.cellAt(led(), 1)).toEqual(lamp);
  const after = game.state.core.time;
  expect(after).toBeGreaterThan(before);
  paint!(undefined);
  expect(game.state.core.time).toBe(after);
  expect(game.state.location.doors![9]!.open).toBe(true);
});

it("keeps the optical display unchanged when the lock rejects a copy", () => {
  const game = withTester(fullDeck());
  expect(game.execute({ ...copyAll, item: 24, badge: 4 }).ok).toBe(true);
  const { stack, term } = inspect(game);
  stack.handle({ type: "move", direction: "west" });
  stack.handle({ type: "switchPanel" });
  const display = () =>
    term
      .toText()
      .split("\n")
      .slice(11, 20)
      .map((row) => row.slice(5, 43));
  const before = display();
  expect(before.join("")).toContain("КАРТА-ЩУП");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("НЕТ ДОПУСКА");
  expect(display()).toEqual(before);
  expect(game.state.location.doors![9]!.locked).toBe(true);
});

it("copies by mouse, keeps the second tester empty and scans the original when selected", () => {
  const game = withTester(withTester());
  const { stack, term } = inspect(game);
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "confirm" });
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("СНЯТЬ ВСЕ"));
  // The key itself is under the glass, right below its name.
  stack.handle({
    type: "pointer",
    kind: "click",
    cell: { x: rows[y]!.indexOf("СНЯТЬ ВСЕ") + 4, y: y + 1 },
  });
  expect(term.toText()).toContain("ПАМЯТЬ 0001/4096");
  const at = game.state.core.time;
  stack.handle({ type: "dropItem" });
  stack.handle({ type: "cancel" });
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("ПАМЯТЬ 0000/4096");
  expect(game.execute(electronic).ok).toBe(false);
  stack.handle({ type: "cancel" });
  stack.handle({ type: "cancel" });
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toContain("1 / 1");
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toContain("КАРТА-ЩУП");
  stack.handle({ type: "switchPanel" });
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).not.toContain("КАРТА-ЩУП");
  expect(game.state.core.time).toBe(at);
  stack.handle({ type: "confirm" });
  expect(game.state.location.doors![9]!.open).toBe(true);
});

it("copies the pass in hand, tells a known one and a burnt one, and folds a floor", () => {
  const game = withTester(fullDeck());
  const { stack, term } = inspect(game);
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "confirm" });
  const { time } = game.state.core;
  expect(term.toText()).toContain("1 / 20");
  stack.handle({ type: "aimShot" });
  expect(term.toText()).toContain("ЗАПИСАНО");
  expect(term.toText()).toContain("ПАМЯТЬ 0001/4096");
  expect(term.toText()).toMatch(/ВОЛКОВ +0188 ✓/u);
  expect(game.state.core.time).toBeGreaterThan(time);
  stack.handle({ type: "aimShot" });
  expect(term.toText()).toContain("УЖЕ В ПАМЯТИ");
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("2 / 20");
  expect(term.toText()).not.toContain("УЖЕ В ПАМЯТИ");
  stack.handle({ type: "aimShot" });
  expect(term.toText()).toContain("КОД НЕ ЧИТАЕТСЯ");
  expect(term.toText()).toContain("ПАМЯТЬ 0001/4096");
  expect(term.toText()).toContain("▾");
  expect(term.toText()).toContain("ВОЛКОВ И.И.");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("▸");
  expect(term.toText()).not.toContain("ВОЛКОВ И.И.");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("ВОЛКОВ И.И.");
});

it("starts for the first time line by line, and at once ever after", () => {
  const game = withTester();
  const frames: Parameters<AnimateTerminalText>[1][] = [];
  const { stack, term } = inspect(game, 80, (_, frame) => {
    frames.push(frame);
    return () => {};
  });
  const see = (part: number | undefined) => {
    frames.at(-1)!(part);
    stack.requestRender();
    return term.toText();
  };
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "confirm" });
  expect(see(0)).toContain("СВЕРЧОК ТП-2  вер. 1.4");
  expect(see(0)).not.toContain("512 КБ");
  // The first line is at its full brightness from the start.
  const rows = term.toText().split("\n");
  const row = rows.findIndex((line) => line.includes("вер. 1.4"));
  expect(term.cellAt(rows[row]!.indexOf("СВЕРЧОК"), row)?.fg).toBe("plasmaHot");
  expect(see(0.2)).toContain("память 512 КБ — ИСПРАВНА");
  expect(see(0.9)).toContain("54 786 дней назад");
  expect(see(undefined)).toContain("ПАМЯТЬ 0000/4096");
  expect(game.state.core.flags).toMatchObject({ "tester.started": true });
  stack.handle({ type: "cancel" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("ПАМЯТЬ 0000/4096");
  expect(term.toText()).not.toContain("вер. 1.4");
});

it("writes a copy only when the reading is over, and none when it is turned off earlier", () => {
  const game = withTester();
  let paint: Parameters<AnimateTerminalText>[1] | undefined;
  const { stack, term } = inspect(game, 80, (_, frame) => {
    paint = frame;
    return () => {
      paint = undefined;
    };
  });
  const copies = () =>
    game.state.location.entities[1]!.inventory!.items.find((item) => item.id === 5)!.badgeCopies;
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "aimShot" });
  paint!(0.3);
  stack.requestRender();
  expect(term.toText()).toContain("ЧТЕНИЕ ▓");
  stack.handle({ type: "cancel" });
  expect(paint).toBeUndefined();
  expect(copies()).toBeUndefined();
  stack.handle({ type: "confirm" });
  stack.handle({ type: "aimShot" });
  paint!(0.6);
  expect(copies()).toHaveLength(1);
  paint!(undefined);
  expect(copies()).toHaveLength(1);
});

it("slides the tester out in steps", () => {
  let paint: Parameters<AnimateTerminalText>[1] | undefined;
  const game = withTester();
  expect(game.execute(copyAll).ok).toBe(true);
  const { stack, term } = inspect(game, 80, (_, frame) => {
    paint = frame;
    return () => {};
  });
  stack.handle({ type: "move", direction: "west" });
  const header = () => {
    stack.requestRender();
    return term
      .toText()
      .split("\n")
      .findIndex((row) => row.includes("ТЕСТЕР ПРОПУСКОВ"));
  };
  const low = header();
  stack.handle({ type: "switchPanel" });
  expect(header()).toBe(low);
  paint!(0.5);
  const half = header();
  paint!(undefined);
  expect(half).toBeLessThan(low);
  expect(header()).toBeLessThan(half);
});

it("remembers the lock, the read help, the person in the body and a damaged rack", () => {
  const game = load(memoryFixture);
  const { core, location } = game.state;
  expect(location.doors![9]!.badgeLock).toEqual({ room: 0, inspected: true });
  expect(core.memo).toEqual({ locks: "read", noise: "opened" });
  const [person] = core.world!.facilities!.ship!.traces!.staff;
  expect(location.corpses![6]!.staff).toEqual({ facility: "ship", id: person!.id });
  expect(content.tiles[location.tiles[5]!]!.id).toBe("tile.serverRackRunning");
  expect(location.terrainDamage).toEqual({ 5: 1 });
  expect(load(encodeSave("again", game.snapshot())).snapshot()).toEqual(game.snapshot());
  const broken = game.snapshot();
  broken.locations[0]!.corpses![6] = {
    ...broken.locations[0]!.corpses![6]!,
    staff: { facility: "ship", id: "nobody" },
  };
  expect(decodeSave(encodeSave("stranger", broken), content).ok).toBe(false);
});
