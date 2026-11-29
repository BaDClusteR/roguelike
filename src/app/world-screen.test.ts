import { expect, it } from "vitest";
import { depot, depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Point } from "../sim/core/geometry";
import { cellIndex, neighbors } from "../sim/core/grid";
import { createGame } from "../sim/game";
import { itemsOnFloor } from "../sim/rules/items";
import { buildStart } from "../sim/world/build-location";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createFontSettings } from "../ui/font-settings";
import { createMainMenu } from "../ui/screens/menus";
import { createHelpScreen } from "../ui/screens/help-screen";
import { bindings } from "../ui/input/bindings";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { isColorId } from "../ui/theme";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);

function setupWorld(
  cols = 80,
  rows = 25,
  allowDevCommands = false,
  actors: readonly {
    id: number;
    templateId: "creature.settler" | "creature.bandit";
    position: Point;
  }[] = [],
) {
  const term = new MemoryTerminal(cols, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  const game = createGame({
    content: depotContent,
    seed: "world-screen",
    start: buildStart({ ...depot, actors }),
    allowDevCommands,
  });
  stack.push(createWorldScreen(stack, game, depotContent, text));
  return { term, game, stack };
}

it("renders an empty inventory", () => {
  const { term, game, stack } = setupWorld();
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot("colors");
  stack.handle({ type: "dropItem" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "cancel" });
  expect(game.state.core.time).toBe(0);
  expect(term.toText()).toContain("32/32");
});

it("scrolls to a selected item without changing game time", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  expect(game.execute({ type: "dev.give", actor: 1, templateId: "item.knife", count: 22 }).ok).toBe(
    true,
  );
  expect(game.execute({ type: "dev.give", actor: 1, templateId: "item.jacket", count: 1 }).ok).toBe(
    true,
  );
  stack.handle({ type: "openInventory" });
  for (let row = 0; row < 22; row += 1) {
    stack.handle({ type: "move", direction: "south" });
  }
  expect(term.toText()).toMatch(/›23 +Куртка/);
  expect(term.toText()).toContain("↑");
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot("colors");
  expect(game.state.core.time).toBe(0);
});

it("chooses among ground items, equips the knife and updates the HUD", () => {
  const { term, game, stack } = setupWorld();
  stack.handle({ type: "pickUp" });
  expect(term.toText()).toContain("НА ПОЛУ");
  expect(term.toText()).toMatch(/Патрон +8 +0,16/);
  expect(term.toText()).toMatchSnapshot("ground");
  expect(term.toColorMap()).toMatchSnapshot("ground colors");
  expect(game.state.core.time).toBe(0);
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Вы подняли нож ×1.");
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toMatchSnapshot("selected");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("В РУКАХ И НА ТЕЛЕ");
  expect(term.toText()).toContain("Enter — снять");
  stack.handle({ type: "cancel" });
  expect(term.toText()).toContain("В руках Нож");
  expect(term.toText()).toContain("Вы экипировали нож.");
  expect(game.state.core.time).toBe(90);
});

it("draws the top floor item under the hero and drops a partial stack through the count control", () => {
  const { term, game, stack } = setupWorld();
  const origin = heroCell(term);
  expect(term.cellAt(origin.x, origin.y)?.ch).toBe("@");
  stack.handle({ type: "move", direction: "west" });
  expect(term.cellAt(origin.x, origin.y)?.ch).toBe("/");
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "pickUp" });
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "splitStack" });
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Бросить 2 из 8");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toMatch(/Патрон +6 +0,12/);
  expect(itemsOnFloor(game.state.location, { x: 12, y: 10 })[0]).toMatchObject({
    templateId: "item.ammo",
    count: 2,
  });
});

function heroCell(term: MemoryTerminal): Point {
  return findText(term, "@");
}

function findText(term: MemoryTerminal, label: string): Point {
  for (const [y, line] of term.toText().split("\n").entries()) {
    const x = line.indexOf(label);
    if (x >= 0) {
      return { x, y };
    }
  }
  throw new Error(`Missing terminal text ${label}.`);
}

it("renders groups, columns and a fixed-width inventory list next to an expanding card", () => {
  const { term, game, stack } = setupWorld(80, 25, true);
  for (const templateId of ["item.knife", "item.jacket", "item.ammo"] as const) {
    expect(game.execute({ type: "dev.give", actor: 1, templateId, count: 1 }).ok).toBe(true);
  }
  stack.handle({ type: "openInventory" });
  for (const label of ["ОРУЖИЕ", "БРОНЯ", "ПРОЧЕЕ"]) {
    expect(term.toText()).toContain(label);
  }
  expect(findText(term, "НОЖ").x).toBe(49);
  expect(term.toText()).toMatchSnapshot("narrow");
  expect(term.toColorMap()).toMatchSnapshot("narrow colors");
  term.resize(120, 40);
  expect(findText(term, "НОЖ").x).toBe(49);
  expect(term.toText()).toMatchSnapshot("wide");
  expect(term.toColorMap()).toMatchSnapshot("wide colors");
});

it("renders help from the binding table and closes it without taking a turn", () => {
  const { term, game, stack } = setupWorld();
  stack.handle({ type: "openHelp" });
  expect(term.toText()).toContain("СПРАВКА");
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot("colors");
  stack.handle({ type: "openHelp" });
  expect(term.toText()).toContain("F1 — справка");
  stack.push(
    createHelpScreen(stack, text, [
      ...bindings,
      { section: "world", label: "wait", codes: ["F8"], action: { type: "wait" } },
    ]),
  );
  expect(term.toText()).toMatch(/Пробел 5 F8 +Пропустить ход/);
  expect(game.state.core.time).toBe(0);
});

it("paints the hero and changes the settler from neutral to hostile after being attacked", () => {
  const { term, stack } = setupWorld(80, 25, false, [
    { id: 6, templateId: "creature.settler", position: { x: 13, y: 10 } },
  ]);
  const hero = heroCell(term);
  expect(term.cellAt(hero.x, hero.y)?.fg).toBe("hero");
  expect(term.cellAt(hero.x + 1, hero.y)).toMatchObject({ ch: "s", fg: "neutral" });
  stack.handle({ type: "aimAttack" });
  stack.handle({ type: "move", direction: "east" });
  expect(term.cellAt(hero.x + 1, hero.y)).toMatchObject({ ch: "s", fg: "hostile" });
});

it("ages ordinary entries with turns and uses the same tones in the journal", () => {
  const { term, stack } = setupWorld();
  stack.handle({ type: "pickUp" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "dropItem" });
  stack.handle({ type: "cancel" });
  const visibleColors = () =>
    ["Вы подняли", "Вы экипировали", "Вы бросили", "нож ×1"].map((label) => {
      const { x, y } = findText(term, label);
      return term.cellAt(x, y)?.fg;
    });
  expect(visibleColors()).toEqual(["faint", "dim", "text", "item"]);
  stack.handle({ type: "openLog" });
  expect(visibleColors()).toEqual(["faint", "dim", "text", "item"]);
});

it("pauses on an emerging hostile and ignores held keys before and after acknowledgement", () => {
  const { term, game, stack } = setupWorld(80, 25, false, [
    { id: 4, templateId: "creature.bandit", position: { x: 25, y: 10 } },
  ]);
  expect(term.toText()).not.toContain("Пробел — продолжить");
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Вы заметили угрозу: бандита.");
  expect(term.toText()).toContain("Пробел — продолжить");
  const paused = structuredClone(game.state);
  for (let repeat = 0; repeat < 20; repeat += 1) {
    stack.handle({ type: "move", direction: "east", repeat: true });
    stack.handle({ type: "wait", repeat: true });
  }
  stack.handle({ type: "cancel" });
  expect(game.state).toEqual(paused);
  expect(term.toText()).toContain("Пробел — продолжить");
  stack.handle({ type: "wait" });
  expect(term.toText()).not.toContain("Пробел — продолжить");
  stack.handle({ type: "move", direction: "east", repeat: true });
  expect(game.state).toEqual(paused);
  stack.handle({ type: "move", direction: "east" });
  expect(game.state.core.time).toBe(paused.core.time + 100);
  expect(game.state.core.log.filter(({ priority }) => priority === "important")).toHaveLength(1);
});

it("uses foreground falloff with an ordinary background and preserves the hero color", () => {
  const { term } = setupWorld();
  const { x, y } = heroCell(term);
  const near = term.cellAt(x + 1, y)!;
  const far = term.cellAt(x + 7, y)!;
  expect(near.bg).toBe("background");
  expect(far.bg).toBe("background");
  expect(far.opacity!).toBeLessThan(near.opacity!);
  expect(term.cellAt(x, y)).toEqual({ ch: "@", fg: "hero", bg: "background" });
});

it("uses an item's special tone on the map and in the cargo manifest", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const content = {
    ...depotContent,
    items: {
      ...depotContent.items,
      "item.knife": { ...depotContent.items["item.knife"], tone: "tech" },
    },
  } as const;
  const game = createGame({
    content,
    seed: "item-tone",
    start: buildStart({ ...depot, actors: [] }),
  });
  stack.push(createWorldScreen(stack, game, content, text));
  const hero = heroCell(term);
  stack.handle({ type: "move", direction: "west" });
  expect(term.cellAt(hero.x, hero.y)).toMatchObject({ ch: "/", fg: "tech" });
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "pickUp" });
  stack.handle({ type: "confirm" });
  stack.handle({ type: "openInventory" });
  const { x, y } = findText(term, "Нож");
  expect(term.cellAt(x, y)).toMatchObject({ fg: "tech", bg: "selection" });
});

it.each([
  [80, 25],
  [120, 40],
])("renders the start and the next room at %s×%s", (cols, rows) => {
  const { term, game, stack } = setupWorld(cols, rows);
  expect(term.toText()).toMatchSnapshot("start");
  expect(term.toColorMap()).toMatchSnapshot("start colors");
  expect(term.toColorMap()).not.toMatch(/tech|psi|lit|glow|lurk/);
  for (let step = 0; step < 30; step += 1) {
    stack.handle({ type: "move", direction: "east" });
  }
  expect(game.state.location.entities[1]?.position).toEqual({ x: 42, y: 10 });
  expect(term.toText()).toMatchSnapshot("next room");
  expect(term.toColorMap()).toMatchSnapshot("next room colors");
});

it("looks up visible and explored tiles, and leaves unknown cells blank", () => {
  const { term, stack } = setupWorld();
  const origin = heroCell(term);
  const hover = (cell: Point) => stack.handle({ type: "pointer", kind: "move", cell });
  hover(origin);
  expect(term.toText()).toContain("Под курсором: Курьер");

  const unknown = { x: 70, y: origin.y };
  hover(unknown);
  expect(term.cellAt(unknown.x, unknown.y)).toBeUndefined();
  expect(term.toText()).not.toContain("Под курсором");

  for (let step = 0; step < 30; step += 1) {
    stack.handle({ type: "move", direction: "east" });
  }
  hover(origin);
  expect(term.cellAt(origin.x, origin.y)).toMatchObject({ ch: ".", fg: "memory" });
  expect(term.toText()).toContain("Пол (разведано)");
  stack.handle({ type: "pointer", kind: "leave" });
  expect(term.toText()).not.toContain("Под курсором");
});

it("follows the walk across the map and keeps the hero visible after resize", () => {
  const { term, game, stack } = setupWorld();
  for (let step = 0; step < 76; step += 1) {
    stack.handle({ type: "move", direction: "east" });
  }
  expect(game.state.location.entities[1]?.position).toEqual({ x: 88, y: 10 });
  expect(heroCell(term).x).toBeLessThan(79);
  term.resize(120, 40);
  expect(heroCell(term).x).toBeLessThan(119);
  expect(term.toText()).toContain("F1 — справка");
});

it("leaves turn and state untouched on a wall and scrolls back to earlier journal entries", () => {
  const { term, game, stack } = setupWorld();
  for (let step = 0; step < 9; step += 1) {
    stack.handle({ type: "move", direction: "west" });
  }
  const state = structuredClone(game.state);
  for (let step = 0; step < 28; step += 1) {
    stack.handle({ type: "move", direction: "west" });
  }
  expect(game.state).toEqual(state);
  expect(term.toText()).toContain(text.t("command.blockedTile"));
  stack.handle({ type: "openLog" });
  expect(term.toText()).toContain(text.t("ui.log.title").toUpperCase());
  expect(term.toText()).not.toContain("Вы вошли в локацию");

  for (let step = 0; step < 12; step += 1) {
    stack.handle({ type: "move", direction: "north" });
  }
  expect(term.toText()).toContain("[0] Вы вошли в локацию");
  expect(game.state).toEqual(state);
  stack.handle({ type: "cancel" });
  stack.handle({ type: "wait" });
  expect(game.state.core.time).toBe(state.core.time + 100);
  expect(game.state.core.log).toEqual(state.core.log);
});

it("validates the authored map, reachable floor, palette and localized names", () => {
  const { location } = buildStart(depot);
  expect(location.width).toBeGreaterThanOrEqual(120);
  expect(location.height).toBeGreaterThanOrEqual(60);
  const templates = [
    ...depotContent.tiles,
    ...Object.values(depotContent.creatures),
    ...Object.values(depotContent.items),
  ];
  expect(new Set(templates.map(({ id }) => id)).size).toBe(templates.length);
  for (const template of templates) {
    expect(text.has(template.nameKey), template.nameKey).toBe(true);
    const role = "fg" in template.glyph ? template.glyph.fg : undefined;
    if (role !== undefined) {
      expect(isColorId(role), role).toBe(true);
    }
    if ("descriptionKey" in template) {
      expect(text.has(template.descriptionKey)).toBe(true);
    }
  }
  expect(text.has(`${location.id}.name`)).toBe(true);
  expect(Object.hasOwn(depotContent.creatures, depot.player.templateId)).toBe(true);
  for (const actor of depot.actors) {
    const tile = location.tiles[cellIndex(actor.position, location.width)];
    expect(Object.hasOwn(depotContent.creatures, actor.templateId)).toBe(true);
    expect(tile !== undefined && depotContent.tiles[tile]?.passable).toBe(true);
  }
  for (const creature of Object.values(depotContent.creatures)) {
    expect(Object.hasOwn(ruLexicon.verbs, creature.naturalWeapon.verbKey)).toBe(true);
    if ("brain" in creature) {
      expect(Object.hasOwn(depotContent.brains, creature.brain)).toBe(true);
    }
  }

  const start = depot.player.position;
  const visited = new Set([cellIndex(start, location.width)]);
  const frontier: Point[] = [start];
  for (const point of frontier) {
    for (const next of neighbors(location, point)) {
      const index = cellIndex(next, location.width);
      const tile = location.tiles[index];
      if (tile !== undefined && depotContent.tiles[tile]?.passable && !visited.has(index)) {
        visited.add(index);
        frontier.push(next);
      }
    }
  }
  expect(visited.size).toBe(
    location.tiles.filter((tile) => depotContent.tiles[tile]?.passable).length,
  );
});

it("shows visible creatures, current health and an explicit attack direction prompt", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const game = createDepotGame();
  stack.push(createWorldScreen(stack, game, depotContent, text));
  expect(term.toText()).toContain("32/32");
  const map = term.toText().split("\n").slice(3, -2).join("\n");
  expect(map).toMatch(/r/);
  expect(map).not.toMatch(/[cbm]/);

  stack.handle({ type: "aimAttack" });
  expect(term.toText()).toContain(text.t("ui.world.aimAttack"));
  stack.handle({ type: "move", direction: "west" });
  expect(term.toText()).toContain(text.t("command.noTarget"));
  expect(game.state.core.time).toBe(0);
});

it("shows the death screen and returns to the main menu on Enter", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const start = buildStart({ ...depot, player: { ...depot.player, position: { x: 19, y: 10 } } });
  const player = start.location.entities[1];
  if (player) {
    player.health = { hp: 1 };
  }
  const game = createGame({ content: depotContent, seed: "screen-death", start });
  const font = createFontSettings({ readFontSize: () => 16, writeFontSize: () => {} }, () => {});
  stack.push(
    createMainMenu(stack, text, font, () => createWorldScreen(stack, game, depotContent, text)),
  );
  stack.handle({ type: "confirm" });
  for (let i = 0; i < 10 && game.state.location.entities[1]; i += 1) {
    stack.handle({ type: "wait" });
  }
  expect(term.toText()).toContain(text.t("ui.death.title"));
  expect(term.toText()).toContain("Крыса укусила вас");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain(text.t("ui.menu.newGame"));
});
