import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import type { Point } from "../sim/core/geometry";
import { cellIndex, cellPoint, neighbors } from "../sim/core/grid";
import type { Game } from "../sim/game";
import { createGame, loadGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { asciiStart } from "../sim/testing/scenario";
import type { ContentRegistry, Look } from "../sim/templates";
import { MemoryTerminal } from "../ui/memory-terminal";
import { heads } from "../content/looks/faces";
import { badgePosition } from "../ui/screens/badge-screen";
import type { LookCard } from "../ui/screens/look-card";
import { drawLookCard, lookCardHeights, showLookCard } from "../ui/screens/look-card";
import { attachedBadgeItem, lookAt } from "../ui/screens/look-subject";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { faceTones } from "../ui/portraits";
import { isColorId } from "../ui/theme";
import { wrapText } from "../ui/widgets/text";
import { createDepotGame } from "./new-game";

const content: ContentRegistry = depotContent;
const text = createTranslator("ru", ruMessages, ruLexicon);
const actor = 1;

function run(game: Game, command: Command): void {
  expect(game.execute(command)).toMatchObject({ ok: true });
}

function cardAt(game: Game, point: Point) {
  return lookAt({ game, content, text, isThreat: (id) => id !== actor, inspecting: true }, point);
}

function shown(card: LookCard, height?: number): string {
  const term = new MemoryTerminal(38, height ?? lookCardHeights(card)[0]!);
  drawLookCard(term, 0, 0, card, height);
  term.flush();
  return term.toText();
}

/** A bright laboratory floor with the hero next to a cell that fits. */
function nextTo(game: Game, fits: (point: Point) => boolean): Point {
  const { location } = game.state;
  for (let cell = 0; cell < location.tiles.length; cell += 1) {
    const point = cellPoint(cell, location.width);
    if (!fits(point)) {
      continue;
    }
    for (const stand of neighbors(location, point)) {
      const tile = content.tiles[location.tiles[cellIndex(stand, location.width)]!];
      if (
        tile?.passable &&
        game.actorAt(stand) === undefined &&
        game.execute({ type: "dev.teleport", actor, to: stand }).ok &&
        game.isVisible(point)
      ) {
        return point;
      }
    }
  }
  throw new Error("No such cell.");
}

function laboratory(seed = "alpha"): Game {
  const game = createDepotGame(seed, { allowDevCommands: true });
  run(game, { type: "dev.goto", actor, location: "location.research.1" });
  run(game, { type: "dev.fullbright", actor, enabled: true });
  return game;
}

const object = (game: Game, id: string) => (point: Point) =>
  Object.values(game.state.location.entities).some(
    (entity) =>
      entity.object === id && entity.position?.x === point.x && entity.position.y === point.y,
  );

it("has a complete picture, a known name and readable lines for every look", () => {
  const { looks, pictures } = content;
  const letters = new Set([".", ...Object.keys(pictures!.tones)]);
  for (const [id, rows] of Object.entries(looks!.pictures)) {
    expect(rows.length, id).toBe(10);
    expect(
      rows.filter((row) => row.length !== 12 || [...row].some((ch) => !letters.has(ch))),
      id,
    ).toEqual([]);
  }
  const used = new Set<string>();
  const check = (id: string, look: Look | undefined, nameKey: string | undefined) => {
    expect(nameKey, id).toBeDefined();
    expect(!look?.picture || looks!.pictures[look.picture], id).toBeTruthy();
    expect(!look?.strip || isColorId(look.strip.tone), id).toBe(true);
    const faceWidth = look?.face ? Math.max(...heads[look.face.head].map((row) => row.length)) : 12;
    const width = 32 - faceWidth;
    for (const key of look?.lines ?? []) {
      used.add(key);
      expect(text.has(key), key).toBe(true);
      const rows = [...wrapText(text.t(nameKey!), width), ...wrapText(text.t(key), width)];
      expect(rows.length, `${id} / ${key}`).toBeLessThanOrEqual(5);
    }
  };
  for (const [id, look] of Object.entries(looks!.creatures)) {
    check(id, look, content.creatures[id as keyof typeof content.creatures]?.nameKey);
  }
  for (const [id, look] of Object.entries(looks!.objects)) {
    check(id, look, content.objects?.[id as `object.${string}`]?.nameKey);
  }
  for (const [id, look] of Object.entries(looks!.tiles)) {
    check(id, look, content.tiles.find((tile) => tile.id === id)?.nameKey);
  }
  expect(
    Object.keys(content.creatures).filter((id) => !Object.hasOwn(looks!.creatures, id)),
  ).toEqual([]);
});

it("shows the masked Courier on hover and lets the keyboard examine the ground underneath", () => {
  const start = asciiStart(["...", ".@.", "..."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  start.location.blood = { 4: { color: "blood.red", amount: 5 } };
  const game = createGame({ start, content, seed: "courier" });
  const point = game.state.location.entities[actor]!.position!;
  const card = lookAt(
    { game, content, text, isThreat: () => false, inspecting: false },
    point,
  )?.card;
  expect(card?.lines.map(({ text }) => text)).toEqual([
    "Курьер",
    "Никто не помнит вашего лица. Но некоторые узнают голос.",
  ]);
  expect(card?.picture?.rows).toEqual(content.looks!.pictures.courier);
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("@"));
  const hover = () =>
    stack.handle({ type: "pointer", kind: "move", cell: { x: rows[y]!.indexOf("@"), y } });
  hover();
  expect(term.toText()).toContain("голос.");
  stack.handle({ type: "inspect" });
  expect(term.toText()).toContain("Лужа крови");
  hover();
  expect(term.toText()).toContain("голос.");
});

it("draws worn armor over the Courier, even when it has no look of its own", () => {
  const { wear, pictures } = content.looks!;
  for (const [cut, rows] of Object.entries(wear!.cuts)) {
    expect(rows, cut).toHaveLength(10);
    expect(
      rows.filter((row) => !/^[123._]{12}$/u.test(row)),
      cut,
    ).toEqual([]);
  }
  const portrait = (id?: `item.${string}`, items = content.items) => {
    const start = asciiStart(["@"], {
      "@": { tile: 0, creature: "creature.courier", player: true },
    });
    const hero = start.location.entities[actor]!;
    if (id) {
      hero.inventory = { items: [{ id: 20, templateId: id, count: 1 }] };
      hero.equipment = { body: 20 };
    }
    const registry = { ...content, items };
    const game = createGame({ start, content: registry, seed: "dressed" });
    const context = { game, content: registry, text, isThreat: () => false, inspecting: false };
    const picture = lookAt(context, { x: 0, y: 0 })!.card.picture!;
    return picture.rows.map((row) =>
      [...row].map((dot) => {
        const tone = dot === "." ? undefined : picture.tones[dot];
        expect(dot === "." || isColorId(tone)).toBe(true);
        return tone;
      }),
    );
  };
  const plain = portrait();
  const armor = Object.values(content.items!).filter((item) => item?.kind === "armor");
  expect(armor.length).toBeGreaterThan(2);
  const seen = new Set([JSON.stringify(plain)]);
  for (const item of armor) {
    const picture = portrait(item!.id);
    // The face stays open: the armor must not hide who it is.
    expect(picture[5]).toEqual(plain[5]);
    seen.add(JSON.stringify(picture));
  }
  expect(seen.size).toBe(armor.length + 1);
  const vest = content.items!["item.vest"]!;
  const unknown = { ...vest, id: "item.testPlate" as const };
  expect(portrait(unknown.id, { ...content.items, [unknown.id]: unknown })).not.toEqual(plain);
  expect(pictures.courier).toHaveLength(10);
});

it("tells a personal locker from a locked one and keeps the words of a place", () => {
  const game = laboratory();
  const personal = nextTo(game, object(game, "object.staffLocker"));
  expect(shown(cardAt(game, personal)!.card)).toContain("ЛИЧНЫЙ ШКАФЧИК");
  expect(cardAt(game, personal)?.card.actions).toEqual([{ key: "E", label: "открыть" }]);
  const locked = nextTo(game, object(game, "object.unusedLocker"));
  const card = cardAt(game, locked)!;
  expect(card.card.lines[1]?.text).toBe("Похоже, им никто не пользовался.");
  expect(card.card.actions).toBeUndefined();
  expect(card.wait).toBeGreaterThan(cardAt(game, personal)?.wait ?? 0);
  expect(cardAt(game, locked)).toEqual(card);
});

it("names remains that nobody can recognise", () => {
  const game = laboratory();
  const point = nextTo(game, (cell) =>
    Object.values(game.state.location.entities).some(
      ({ object, staff, templateId, position }) =>
        object === "object.staffRemains" &&
        !staff &&
        !templateId &&
        position?.x === cell.x &&
        position.y === cell.y,
    ),
  );
  expect(shown(cardAt(game, point)!.card)).toContain("Останки сотрудника");
});

it("describes doors only by what can be seen on them", () => {
  const game = laboratory();
  const { location } = game.state;
  const door = (fits: (door: NonNullable<typeof location.doors>[number]) => boolean) => {
    const point = nextTo(game, (cell) => {
      const found = location.doors?.[cellIndex(cell, location.width)];
      return !!found && fits(found);
    });
    return cardAt(game, point)!.card;
  };
  const reader = door(({ badgeLock, open, powered }) => !!badgeLock && !open && !powered);
  expect(shown(reader)).toMatch(/ПРОПУСКНОЙ ЗАМОК[\s\S]*На замке светится/u);
  expect(shown(reader)).not.toContain("Допуск");
  expect(reader.actions?.[0]?.label).toBe("приложить");
  // After one look at the display the card remembers who may pass.
  const lock = nextTo(game, (cell) => {
    const found = location.doors?.[cellIndex(cell, location.width)];
    return !!found?.badgeLock && !found.open && !found.powered;
  });
  run(game, { type: "inspectLock", actor, target: lock });
  expect(shown(cardAt(game, lock)!.card)).toMatch(/Допуск: \d+ чел\.[\s\S]*Подходящего[\s\S]*нет/u);
  const closed = door(
    ({ badgeLock, open, locked, powered }) => !badgeLock && !open && !locked && !powered,
  );
  expect(closed.strip).toBeUndefined();
  expect(closed.actions).toEqual([{ key: "O", label: "открыть" }]);
});

it("shows the room on the sign of a closed and an open door", () => {
  const start = asciiStart(["@+."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
    "+": { tile: 7 },
  });
  start.location.doors = { 1: { open: false, closedTile: 7, openTile: 8 } };
  start.location.facility = {
    id: "research",
    byCell: new Uint16Array([0, 0, 1]),
    signs: { 1: 0 },
    lamps: {},
    revealed: {},
    spoken: {},
    rooms: [{ id: 0, role: "server", zone: "work", cells: [2], doors: [1], score: 0 }],
  };
  const game = createGame({ start, content, seed: "sign" });
  const target = { x: 1, y: 0 };
  const lines = () => cardAt(game, target)!.card.lines;
  expect(lines()).toEqual([
    { text: "Закрытая дверь", tone: "hero" },
    { text: "«Серверная»", tone: "dim" },
  ]);
  run(game, { type: "openDoor", actor, target });
  expect(lines()).toEqual([
    { text: "Открытая дверь", tone: "hero" },
    { text: "«Серверная»", tone: "dim" },
  ]);
  const state = game.snapshot();
  const rooms = state.locations[0]!.facility!.rooms;
  rooms[0] = { ...rooms[0]!, role: "empty" };
  const unsigned = loadGame(state, content);
  expect(cardAt(unsigned, target)?.card.lines[1]).toEqual({ text: "Таблички нет", tone: "dim" });
});

it("shows blood only on inspection and keeps objects above the stain", () => {
  const start = asciiStart(["@...."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  start.location.blood = {
    1: { color: "blood.red", amount: 1 },
    2: { color: "blood.red", amount: 3 },
    3: { color: "blood.red", amount: 4 },
    4: { color: "blood.red", amount: 5 },
  };
  start.location.corpses = { 2: { position: { x: 4, y: 0 }, templateId: "creature.bandit" } };
  const game = createGame({ start, content, seed: "stains", allowDevCommands: true });
  run(game, { type: "dev.fullbright", actor, enabled: true });
  const views = ["Капля крови", "Несколько капель крови", "Лужа крови"].map((name, i) => {
    const point = { x: i + 1, y: 0 };
    expect(
      lookAt({ game, content, text, isThreat: () => false, inspecting: false }, point),
    ).toBeUndefined();
    const { card } = cardAt(game, point)!;
    expect(card.lines[0]?.text).toBe(name);
    return shown(card);
  });
  expect(views.join("\n\n")).toMatchSnapshot();
  expect(cardAt(game, { x: 4, y: 0 })!.card.strip?.left).toBe("ОСТАНКИ");
});

it("compares a weapon on the floor with the one in the hands", () => {
  const start = asciiStart(["....", ".@..", "...."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const hero = start.location.entities[actor]!;
  hero.inventory = { items: [{ id: 40, templateId: "item.knife", count: 1 }] };
  hero.equipment = { hand: 40 };
  const drop = (id: number, templateId: `item.${string}`, x: number, count = 1) => {
    start.location.entities[id] = {
      id,
      position: { x, y: 1 },
      item: { id, templateId, count },
    };
  };
  drop(20, "item.baton", 1);
  drop(21, "item.cannedFood", 2, 3);
  drop(22, "item.ammo", 3, 6);
  drop(23, "item.pistol", 3);
  const game = createGame({ start, content, seed: "cards", allowDevCommands: true });
  run(game, { type: "dev.fullbright", actor, enabled: true });
  const cards = [1, 2, 3].map((x) => cardAt(game, { x, y: 1 })!.card);
  expect(cards.map((card) => shown(card)).join("\n\n")).toMatchSnapshot("full");
  expect(shown(cards[0]!, 6)).toMatchSnapshot("brief");
  expect(cards[0]!.actions).toEqual([{ key: ",", label: "взять" }]);
  expect(cards[1]!.actions).toBeUndefined();
});

it("always finds a card that leaves the hero and the target in sight", () => {
  const lines = [{ text: "Мутант", tone: "hero" }] as const;
  const badge = {} as NonNullable<LookCard["badge"]>;
  const kinds: LookCard[] = [
    { lines },
    { lines, strip: { left: "", tone: "item" } },
    { lines, strip: { left: "", tone: "item" }, showcase: true },
    { lines, strip: { left: "", tone: "item" }, badge },
  ];
  const covered: string[] = [];
  for (const card of kinds) {
    for (let x = 2; x < 78; x += 1) {
      for (let y = 5; y < 19; y += 1) {
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
          [9, 3],
          [-9, -3],
        ] as const) {
          const hero = { x: x + dx, y: y + dy };
          if (hero.x < 1 || hero.x > 78 || hero.y < 5 || hero.y > 18) {
            continue;
          }
          const open = lookCardHeights(card).some((height) => {
            const place = badgePosition(80, 19, { x, y }, hero, { width: 38, height });
            return place && !place.coversHero && place.y + height <= 19 && place.y >= 1;
          });
          if (!open) {
            covered.push(`${lookCardHeights(card)[0]} ${x},${y} ${dx},${dy}`);
          }
        }
      }
    }
  }
  expect(covered).toEqual([]);
});

it("waits for the mouse, longer over furniture, and puts the card away on any key", () => {
  const start = asciiStart([".....", ".@...", "....."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const point = { x: 2, y: 1 };
  start.location.entities[20] = { id: 20, position: point, object: "object.unusedLocker" };
  const game = createGame({ start, content, seed: "hover", allowDevCommands: true });
  run(game, { type: "dev.fullbright", actor, enabled: true });
  const term = new MemoryTerminal(110, 40);
  const stack = new ScreenStack(term, (draw) => draw());
  const waits: number[] = [];
  let fire: (() => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, content, text, {
      scheduleBadge(ms, show) {
        waits.push(ms);
        fire = show;
        return () => {
          fire = undefined;
        };
      },
    }),
  );
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("@"));
  const x = rows[y]!.indexOf("@");
  const hero = game.state.location.entities[actor]!.position!;
  const cell = { x: x + point.x - hero.x, y: y + point.y - hero.y };
  const open = () => term.toText().includes("┌────────────────────────────────────┐");
  stack.handle({ type: "pointer", kind: "move", cell });
  expect(waits).toEqual([420]);
  expect(open()).toBe(false);
  fire!();
  expect(open()).toBe(true);
  stack.handle({ type: "wait" });
  expect(open()).toBe(false);
  stack.handle({ type: "pointer", kind: "move", cell: { x: cell.x, y: cell.y + 1 } });
  stack.handle({ type: "pointer", kind: "move", cell });
  fire!();
  expect(open()).toBe(true);
});

it("lies over the glass below the map when it does not fit above it", () => {
  const start = asciiStart([".....", ".@...", "....."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const point = { x: 2, y: 1 };
  start.location.entities[20] = { id: 20, position: point, object: "object.unusedLocker" };
  const game = createGame({ start, content, seed: "over-all", allowDevCommands: true });
  run(game, { type: "dev.fullbright", actor, enabled: true });
  const card = cardAt(game, point)!.card;
  const at = { x: 40, y: 4 };
  const rowsWith = (bottom: number) => {
    const term = new MemoryTerminal(80, 25);
    showLookCard(term, bottom, at, { x: 39, y: 4 }, card);
    term.flush();
    return term
      .toText()
      .split("\n")
      .flatMap((row, y) => (row.trim() ? [y] : []));
  };
  // With room on the map it keeps to the map, without it the whole card lies over the instruments.
  expect(Math.max(...rowsWith(24))).toBeLessThan(24);
  expect(rowsWith(24).length).toBeGreaterThan(5);
  const rows = rowsWith(5);
  expect(Math.max(...rows)).toBeGreaterThanOrEqual(5);
  expect(rows).toHaveLength(rowsWith(24).length);
});

it("tells which skill an action takes and colors it by whether the hero has enough", () => {
  const start = asciiStart([".....", ".@...", "....."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
  });
  const crate = { x: 2, y: 1 };
  start.location.entities[20] = { id: 20, position: crate, object: "object.facilityCrate" };
  const game = createGame({ start, content, seed: "skills", allowDevCommands: true });
  run(game, { type: "dev.fullbright", actor, enabled: true });
  const look = (strength: number) => {
    run(game, { type: "dev.setStat", actor, attribute: "strength", value: strength });
    const { card } = cardAt(game, crate)!;
    const term = new MemoryTerminal(38, lookCardHeights(card)[0]!);
    drawLookCard(term, 0, 0, card);
    term.flush();
    const rows = term.toText().split("\n");
    const y = rows.findIndex((row) => row.includes("сдвинуть"));
    const color = (word: string) => term.cellAt(rows[y]!.indexOf(word), y)?.fg;
    return { row: rows[y]!, color };
  };
  const weak = look(5);
  expect(weak.row).toContain("Шаг — сдвинуть · Сила 8 (у вас 5)");
  expect([weak.color("сдвинуть"), weak.color("Сила")]).toEqual(["action", "hostile"]);
  const strong = look(8);
  expect(strong.row).toContain("Сила 8 ");
  expect(strong.row).not.toContain("у вас");
  expect([strong.color("сдвинуть"), strong.color("Сила")]).toEqual(["action", "ok"]);
});

it("hangs the badge under the remains and keeps it on the one who died with it", () => {
  const game = laboratory();
  const { location } = game.state;
  const point = nextTo(game, (cell) =>
    Object.values(location.entities).some(
      (entity) =>
        entity.object === "object.staffRemains" &&
        !!attachedBadgeItem(content, entity) &&
        entity.position?.x === cell.x &&
        entity.position.y === cell.y,
    ),
  );
  const { card } = cardAt(game, point)!;
  expect(card.badge).toBeDefined();
  expect(shown(card)).toMatch(/ОСТАНКИ[\s\S]*E — обыскать[\s\S]*│/u);
  expect(shown(card)).toMatchSnapshot();
  const colors = ({ badge, picture }: LookCard) => {
    const { h, s, c } = faceTones(badge!.badge);
    expect(picture!.tones).toMatchObject({ n: h, w: c });
    return { skin: s, own: picture!.tones["a"] };
  };
  const { skin, own } = colors(card);
  expect(own).toBe(skin);

  const aged = game.snapshot();
  const floor = aged.locations.find(({ id }) => id === location.id)!;
  const body = Object.values(floor.corpses!).find(
    ({ position }) => position.x === point.x && position.y === point.y,
  )!;
  Object.assign(body, { skeleton: true });
  const bones = cardAt(loadGame(aged, content), point)!.card;
  expect(bones.badge).toEqual(card.badge);
  expect(shown(bones)).toContain("Одни кости.");
  expect(bones.picture?.rows).toEqual(content.looks!.pictures.bonesKnown);

  const infected = Object.values(location.entities).find(
    (entity) => entity.actor && entity.staff && attachedBadgeItem(content, entity),
  )!;
  const place = { ...infected.position! };
  expect(
    neighbors(location, place).some((to) => game.execute({ type: "dev.teleport", actor, to }).ok),
  ).toBe(true);
  run(game, { type: "dev.setHealth", actor, target: infected.id, hp: 0 });
  const dead = cardAt(game, place)!.card;
  expect(dead.strip?.left).toBe("ОСТАНКИ");
  expect(dead.badge).toBeDefined();
  // Of the infected only the hair and the clothes have stayed the same.
  expect(colors(dead).own).toBe("portraitTurned");
  // Without the badge the body still looks the same, in a loaded game as well.
  const save = game.snapshot();
  const here = save.locations.find(({ id }) => id === location.id)!;
  const badge = Object.values(here.entities).find(
    ({ item, position }) => item?.staff && position?.x === place.x && position.y === place.y,
  )!;
  delete here.entities[badge.id];
  const loaded = decodeSave(encodeSave("body", save), content);
  if (!loaded.ok) {
    throw new Error(loaded.reason);
  }
  const bare = cardAt(loadGame(loaded.value.snapshot, content), place)!.card;
  expect(bare.badge).toBeUndefined();
  expect(bare.picture).toEqual(dead.picture);
});
