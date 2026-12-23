import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createGame } from "../sim/game";
import { heldGun } from "../sim/rules/items";
import { asciiStart } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const text = createTranslator("ru", ruMessages, ruLexicon);

function setup(
  withTargets = true,
  loaded = 3,
  animate?: NonNullable<Parameters<typeof createWorldScreen>[4]>["animateShot"],
  animateTerminalText?: NonNullable<Parameters<typeof createWorldScreen>[4]>["animateTerminalText"],
) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const start = asciiStart(
    [
      ".............",
      withTargets ? "...r........." : ".............",
      withTargets ? ".@..#...s...." : ".@..#........",
      withTargets ? "....s........" : ".............",
      ".............",
    ],
    {
      ".": { tile: 0 },
      "#": { tile: 1 },
      "@": { tile: 0, creature: "creature.courier", player: true },
      r: { tile: 0, creature: "creature.rat" },
      s: { tile: 0, creature: "creature.settler" },
    },
    "location.depot",
  );
  const player = start.location.entities[1]!;
  player.inventory = {
    items: [
      { id: 20, templateId: "item.pistol", count: 1, loaded },
      { id: 21, templateId: "item.ammo", count: 3 },
    ],
  };
  player.equipment = { hand: 20 };
  const game = createGame({ content: depotContent, start, seed: "aim-screen" });
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      animateShot: animate,
      animateTerminalText,
    }),
  );
  const rounds = () => heldGun(depotContent, game.state.location.entities[1]!)?.item.loaded;
  return { game, stack, term, rounds };
}

function find(term: MemoryTerminal, label: string) {
  const lines = term.toText().split("\n");
  const y = lines.findIndex((line) => line.includes(label));
  if (y < 0) {
    throw new Error(`Missing terminal text ${label}`);
  }
  return { x: lines[y]!.indexOf(label), y };
}

it("cycles only hostiles and predicts the actual hit chance without advancing the world", () => {
  const { game, stack, term } = setup();
  stack.handle({ type: "aimShot" });
  expect(term.toText()).toContain("Крыса · чисто 92% · задел 8% · промах 0%");
  expect(term.toText()).toMatchSnapshot("first");
  stack.handle({ type: "cycleTarget", delta: 1 });
  expect(term.toText()).toContain("Крыса · чисто 92% · задел 8% · промах 0%");
  const hero = find(term, "@");
  stack.handle({ type: "pointer", kind: "click", cell: { x: hero.x + 3, y: hero.y + 1 } });
  expect(term.toText()).toContain("Поселенец · чисто 95% · задел 5% · промах 0%");
  expect(term.toText()).toMatchSnapshot("manual neutral target");
  stack.handle({ type: "cycleTarget", delta: 1 });
  expect(term.toText()).toContain("Крыса · чисто 92% · задел 8% · промах 0%");
  stack.handle({ type: "cancel" });
  expect(term.toText()).not.toContain("Прицел");
  expect(game.state.core.time).toBe(0);
});

it("selects with the mouse, stops the preview at a wall, then clicks to fire", () => {
  const { game, stack, term, rounds } = setup(false);
  const hero = find(term, "@");
  stack.handle({ type: "aimShot" });
  stack.handle({ type: "pointer", kind: "click", cell: { x: hero.x + 7, y: hero.y } });
  expect(term.toText()).toContain("Преграда на линии огня · Стена");
  expect(term.cellAt(hero.x + 3, hero.y)).toMatchObject({ ch: "×", bg: "selection" });
  expect(term.cellAt(hero.x + 4, hero.y)).toBeUndefined();
  expect(term.toText()).toMatchSnapshot("wall");
  expect(term.toColorMap()).toMatchSnapshot("wall colors");
  expect(rounds()).toBe(3);
  stack.handle({ type: "pointer", kind: "click", cell: find(term, "Enter") });
  expect(rounds()).toBe(2);
  expect(term.toText()).toContain("Пистолет 2/6");
  expect(term.toText()).toContain("Ваш выстрел пришёлся в преграду.");
  expect(game.state.core.time).toBe(90);
});

it("marks the effective range on a long, open trajectory", () => {
  const { stack, term } = setup(false);
  const hero = find(term, "@");
  stack.handle({ type: "aimShot" });
  stack.handle({ type: "pointer", kind: "click", cell: { x: hero.x + 7, y: hero.y - 2 } });
  const marker = find(term, "|");
  expect(marker.x - hero.x).toBe(4);
  expect(term.cellAt(marker.x, marker.y)).toMatchObject({ fg: "warn", bg: "selection" });
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot("range colors");
});

it("rejects aiming an empty gun and re-enables aiming after reload", () => {
  const { game, stack, term, rounds } = setup(false, 0);
  stack.handle({ type: "aimShot" });
  expect(term.toText()).toContain("Оружие разряжено.");
  expect(term.toText()).not.toContain("Прицел");
  expect(game.state.core.time).toBe(0);
  stack.handle({ type: "reload" });
  expect(rounds()).toBe(3);
  expect(game.state.core.time).toBe(105);
  expect(term.toText()).toContain("Вы перезарядили пистолет (+3).");
  stack.handle({ type: "aimShot" });
  expect(term.toText()).toContain("Прицел");
});

it("asks for a different aiming cell before consuming a round", () => {
  const { game, stack, term, rounds } = setup(false);
  stack.handle({ type: "aimShot" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Выберите другую клетку для выстрела.");
  expect(rounds()).toBe(3);
  expect(game.state.core.time).toBe(0);
});

it("shows the shot trajectory after the turn and accepts input during its animation", () => {
  let paint: ((progress: number | undefined) => void) | undefined;
  const { game, stack, term } = setup(false, 3, (frame) => {
    paint = frame;
  });
  stack.handle({ type: "aimShot" });
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "move", direction: "east" });
  stack.handle({ type: "confirm" });
  expect(game.state.core.time).toBe(90);
  expect(paint).toBeDefined();
  paint?.(0.5);
  expect(term.toText()).toContain("∙");
  stack.handle({ type: "wait" });
  expect(game.state.core.time).toBe(190);
  paint?.(undefined);
  expect(term.toText()).not.toContain("∙");
});

it("aims on Shift-hover without overriding keyboard aim while the mouse is still", () => {
  const { game, stack, term } = setup(false);
  const hero = find(term, "@");
  stack.handle({ type: "aimShot" });
  const cell = { x: hero.x + 2, y: hero.y };
  stack.handle({ type: "pointer", kind: "move", cell });
  expect(term.cellAt(hero.x, hero.y)?.ch).toBe("⌖");
  stack.handle({ type: "shift", pressed: true });
  expect(term.cellAt(hero.x, hero.y)?.ch).toBe("⌖");
  stack.handle({ type: "pointer", kind: "move", cell, shift: true });
  expect(term.cellAt(cell.x, cell.y)?.ch).toBe("⌖");
  stack.handle({ type: "move", direction: "north" });
  expect(term.cellAt(cell.x, cell.y - 1)?.ch).toBe("⌖");
  stack.handle({ type: "shift", pressed: false });
  stack.handle({ type: "pointer", kind: "move", cell });
  expect(term.cellAt(cell.x, cell.y - 1)?.ch).toBe("⌖");
  expect(game.state.core.time).toBe(0);
});

it("flashes the empty weapon without tinting the space before cargo", () => {
  let paint: ((progress: number | undefined) => void) | undefined;
  const { stack, term } = setup(false, 0, undefined, (_duration, next) => {
    paint = next;
    return () => {};
  });
  stack.handle({ type: "aimShot" });
  paint?.(1 / 6);
  stack.requestRender();
  const held = find(term, "Пистолет 0/6");
  const load = find(term, "Груз");
  expect(term.cellAt(held.x, held.y)?.layers).toContainEqual({
    color: "warn",
    opacity: 0.6,
    backgroundOnly: true,
  });
  expect(term.cellAt(held.x + "Пистолет 0/6".length, held.y)?.layers).toBeUndefined();
  expect(term.cellAt(load.x, load.y)?.layers).toBeUndefined();
});

it("leaves nothing of the longer line under the odds of a zone", () => {
  const { stack, term } = setup();
  stack.handle({ type: "aimShot" });
  stack.handle({ type: "aimZone" });
  const line = term
    .toText()
    .split("\n")
    .find((row) => row.includes("промах"))!;
  expect(line).toMatch(/промах \d+%\s*$/u);
});

it("tells by the reticle what kind of shot there is and draws no line where a hit is luck", () => {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const start = asciiStart(
    ["...s.........", ".@.......s...", "............."],
    {
      ".": { tile: 0 },
      "@": { tile: 0, creature: "creature.courier", player: true },
      s: { tile: 0, creature: "creature.settler" },
    },
    "location.depot",
  );
  const player = start.location.entities[1]!;
  player.inventory = { items: [{ id: 20, templateId: "item.sawnOff", count: 1, loaded: 2 }] };
  player.equipment = { hand: 20 };
  const game = createGame({ content: depotContent, start, seed: "aim-reticle" });
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const hero = find(term, "@");
  stack.handle({ type: "aimShot" });
  const reticle = (dx: number) => {
    stack.handle({ type: "pointer", kind: "click", cell: { x: hero.x + dx, y: hero.y } });
    term.flush();
    const cell = term.cellAt(hero.x + dx, hero.y);
    return cell?.overlay?.fg ?? cell?.fg;
  };
  // A sawn-off: called shots up to 3 cells, plain ones up to 6, luck past them.
  const near = (dx: number, dy: number) => {
    stack.handle({ type: "pointer", kind: "click", cell: { x: hero.x + dx, y: hero.y + dy } });
    term.flush();
    return term.cellAt(hero.x + dx, hero.y + dy)?.overlay?.fg;
  };
  expect(near(2, -1)).toBe("hero");
  expect(reticle(5)).toBe("dim");
  expect(reticle(8)).toBe("faint");
  expect(term.toText()).toContain("Поселенец слишком далеко: попасть почти невозможно · чисто 2%");
  expect(term.cellAt(hero.x + 3, hero.y)?.ch).not.toBe("·");
  // The settler under the reticle is not lost from sight.
  expect(term.cellAt(hero.x + 8, hero.y)).toMatchObject({ ch: "s", overlay: { ch: "⌖" } });
});
