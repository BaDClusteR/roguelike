import { expect, it, vi } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { SaveHeader } from "../sim/save/types";
import { createFontSettings } from "../ui/font-settings";
import type { InputAction } from "../ui/input/input";
import { MemoryTerminal } from "../ui/memory-terminal";
import { skyline } from "../ui/screens/menu-scene";
import type { MainMenuOptions } from "../ui/screens/menus";
import { createMainMenu } from "../ui/screens/menus";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);

const save: SaveHeader = {
  id: "save",
  playthroughId: "run",
  name: "",
  kind: "auto",
  createdAt: 1,
  summary: {
    time: 252 * 6000,
    level: 3,
    location: "location.research.4.name",
    cheats: false,
    seed: "4F2A-91C7",
  },
};

function setupMenu(cols = 80, rows = 25, options: Partial<MainMenuOptions> = {}) {
  const term = new MemoryTerminal(cols, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  const storage = { readFontSize: () => 16, writeFontSize: vi.fn() };
  const font = createFontSettings(storage, vi.fn());
  stack.push(
    createMainMenu(stack, text, font, {
      newGame: () => createWorldScreen(stack, createDepotGame(), depotContent, text),
      calendar: depotContent.calendar,
      ...options,
    }),
  );
  const send = (...actions: InputAction[]) => actions.forEach((action) => stack.handle(action));
  const find = (label: string) => {
    const lines = term.toText().split("\n");
    const y = lines.findIndex((line) => line.includes(label));
    return { x: lines[y]?.indexOf(label) ?? -1, y };
  };
  const click = (label: string) =>
    send({ type: "pointer", kind: "click", cell: find(label) } as InputAction);
  const selected = () =>
    term
      .toText()
      .split("\n")
      .find((line) => line.includes("▌"))
      ?.split("▌")[1]
      ?.trim()
      .split(/\s{2,}/u)[0];
  return { term, stack, storage, send, find, click, selected };
}

const resume = (latest: () => SaveHeader | undefined = () => save) => ({
  latest,
  resume: vi.fn(),
  load: vi.fn(),
});

it.each([
  [80, 25],
  [120, 40],
])("draws the road to the settlement in a %s × %s grid", (cols, rows) => {
  const { term } = setupMenu(cols, rows, { resume: resume(), randomSeed: () => "77B0-12EF" });
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot("colors");
});

it("only adds to the picture when the window grows", () => {
  const small = setupMenu(80, 24).term;
  const large = setupMenu(140, 48).term;
  // The sky and the ground around the middle; the heading moves and the last row holds the hints.
  const missing: string[] = [];
  for (let y = 8; y < 23; y += 1) {
    for (let x = 0; x < 80; x += 1) {
      const here = small.cellAt(x, y);
      const there = large.cellAt(x + 30, y + 12);
      if (here?.ch !== there?.ch || here?.fg !== there?.fg || here?.bg !== there?.bg) {
        missing.push(`${x},${y}`);
      }
    }
  }
  expect(missing).toEqual([]);
});

it("continues the skyline on both sides without touching the part that is always seen", () => {
  const core = skyline(80);
  expect(core).toHaveLength(80);
  const wide = skyline(301);
  const wider = skyline(401);
  expect(wide).toHaveLength(301);
  expect(wide.slice(110, 190)).toEqual(core);
  expect(wider.slice(50, 351)).toEqual(wide);
  expect(wider.every((height) => height >= 1 && height <= 7)).toBe(true);
  expect(new Set(wider.slice(0, 160)).size).toBeGreaterThan(4);
});

it("shows the beacon, both lit windows and the courier in the smallest window", () => {
  const { term } = setupMenu();
  expect(term.cellAt(14, 8)).toMatchObject({ fg: "danger", bg: "memory" });
  expect(term.cellAt(57, 10)).toMatchObject({ fg: "warn" });
  expect(term.cellAt(61, 10)).toMatchObject({ bg: "warn" });
  expect(term.cellAt(54, 15)).toMatchObject({ ch: "@", fg: "hero" });
});

it("offers to continue once a save is found unless the player has already chosen", () => {
  const found: { save?: SaveHeader } = {};
  const actions = resume(() => found.save);
  const { term, stack, send, selected } = setupMenu(80, 25, { resume: actions });
  expect(selected()).toBe("Новая игра");
  expect(term.toText()).not.toContain("в пути");
  found.save = save;
  stack.requestRender();
  expect(selected()).toBe("Продолжить");
  expect(term.toText()).toContain("Исследовательский комплекс · уровень 4");
  expect(term.toText()).toContain("· ваш уровень 3");
  expect(term.toText()).toContain("в пути 4 ч 12 мин · сид 4F2A-91C7");
  expect(term.toText()).not.toContain("Курьер ·");
  send({ type: "confirm" });
  expect(actions.resume).toHaveBeenCalledTimes(1);

  const moved = setupMenu(80, 25, { resume: resume(() => found.save) });
  moved.send({ type: "move", direction: "south" });
  moved.stack.requestRender();
  expect(moved.selected()).toBe("Новая игра");
});

it("skips unavailable items and changes the settings in place", () => {
  const { term, send, storage, selected, click } = setupMenu();
  click("Продолжить");
  expect(selected()).toBe("Новая игра");
  send({ type: "move", direction: "south" });
  expect(selected()).toBe("Настройки");
  send({ type: "confirm" });
  expect(term.toText()).toContain("◄ 16 ►");
  send({ type: "move", direction: "east" });
  expect(term.toText()).toContain("◄ 17 ►");
  click("◄ 17");
  expect(term.toText()).toContain("◄ 16 ►");
  expect(storage.writeFontSize.mock.calls).toEqual([[17], [16]]);
  send({ type: "cancel" });
  expect(selected()).toBe("Настройки");
});

it("starts the world whose seed is shown, or the pasted one", () => {
  const seeds = ["AAAA-0001", "BBBB-0002", "CCCC-0003"];
  const newGame = vi.fn(() => ({ onAction: () => {}, render: () => {} }));
  const { term, stack, send, click } = setupMenu(80, 25, {
    newGame,
    randomSeed: () => seeds.shift()!,
  });
  expect(term.toText()).toContain("Сид нового мира AAAA-0001");
  click("Новая игра");
  expect(stack.wantsPaste).toBe(true);
  expect(term.toText()).toContain("он будет AAAA-0001");
  send({ type: "confirm" });
  expect(newGame).toHaveBeenLastCalledWith("AAAA-0001");
  stack.pop();
  expect(term.toText()).toContain("Сид нового мира BBBB-0002");
  click("Новая игра");
  send({ type: "paste", text: " 4F2A-91C7\n" }, { type: "confirm" });
  expect(newGame).toHaveBeenLastCalledWith("4F2A-91C7");
});

it("copies the whole seed of the new world by a click, but not the one of the save", async () => {
  const long = "0b5e6a5e-5b3c-4d5c-9a55-1f2e3d4c5b6a";
  const copy = vi.fn(() => Promise.resolve());
  let expire: (() => void) | undefined;
  const schedule = (_ms: number, run: () => void) => ((expire = run), () => {});
  const { term, stack, click } = setupMenu(80, 25, {
    resume: resume(),
    randomSeed: () => long,
    seedCopying: { copy, schedule },
  });
  click("сид 4F2A-91C7");
  expect(copy).not.toHaveBeenCalled();
  click("Сид нового мира 0b5e6a5e");
  expect(copy).toHaveBeenCalledWith(long);
  await vi.waitFor(() => expect(term.toText()).toContain("Сид скопирован"));
  expire?.();
  stack.requestRender();
  expect(term.toText()).toContain("Сид нового мира 0b5e6a5e-5b3c-4d5c-…");
  copy.mockImplementation(() => Promise.reject(new Error("denied")));
  click("Сид нового мира");
  await vi.waitFor(() => expect(term.toText()).toContain("Не удалось скопировать сид"));
});

it("opens the world by mouse and starts a fresh game after returning to the menu", () => {
  const { term, send, click } = setupMenu();
  const open = () => click("Новая игра");
  open();
  const initial = term.toText();
  expect(initial).toContain(text.t("log.locationEntered", { location: "location.depot.name" }));
  expect(initial).toContain("@");

  send({ type: "move", direction: "east" });
  expect(term.toText()).not.toBe(initial);
  send({ type: "cancel" });
  expect(term.toText()).toContain(text.t("ui.menu.newGame"));
  open();
  expect(term.toText()).toBe(initial);
});

it("offers the memo between the saves and the settings and returns to the settings", () => {
  const open = vi.fn();
  const { term, send, click, selected, find } = setupMenu(80, 25, {
    resume: resume(),
    memo: { hasUnread: true, open },
  });
  expect(term.toText()).toContain("Памятка •");
  // The lines about the save move down together with the menu.
  expect(find("ваш уровень").y).toBeGreaterThan(find("Настройки").y + 1);
  click("Памятка");
  expect(open).toHaveBeenCalledTimes(1);
  click("Настройки");
  send({ type: "cancel" });
  expect(selected()).toBe("Настройки");
});
