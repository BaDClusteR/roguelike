import { expect, it, vi } from "vitest";
import { createTranslator } from "../i18n";
import { ruMessages } from "../locale/ru/messages";
import { createFontSettings } from "../ui/font-settings";
import type { Direction } from "../ui/input/input";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createPauseScreen } from "../ui/screens/pause-screen";
import type { PauseActions, PauseProgress } from "../ui/screens/pause-screen";
import { ScreenStack } from "../ui/screens/screen-stack";

const text = createTranslator("ru", ruMessages);

function open(progress: Partial<PauseProgress> = {}, extra: Partial<PauseActions> = {}) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let size = 16;
  const font = createFontSettings(
    { readFontSize: () => 16, writeFontSize: () => {} },
    (next) => (size = next),
  );
  const actions = {
    heroCell: () => ({ x: 60, y: 12 }),
    progress: () => ({
      minutes: 12,
      kept: false,
      hours: 4,
      gameMinutes: 12,
      level: 3,
      seed: "4F2A-91C7",
      mood: "ui.pause.rain",
      ...progress,
    }),
    save: vi.fn(),
    load: vi.fn(),
    help: vi.fn(),
    memo: { hasUnread: true, open: vi.fn() },
    exit: vi.fn(),
    saveAndExit: vi.fn(() => Promise.resolve()),
    error: () => "save.storage",
    ...extra,
  };
  const weather = {
    enabled: true,
    toggle() {
      weather.enabled = !weather.enabled;
    },
  };
  const world = {
    onAction: vi.fn(),
    render(target: MemoryTerminal) {
      for (let y = 0; y < target.rows; y += 1) {
        for (let x = 0; x < target.cols; x += 1) {
          target.put(x, y, ".", "floor");
        }
      }
    },
  };
  stack.push(world as never);
  const screen = createPauseScreen(stack, text, font, actions, weather);
  stack.push(screen);
  const press = (...directions: Direction[]) =>
    directions.forEach((direction) => stack.handle({ type: "move", direction }));
  return { term, stack, screen, actions, weather, press, size: () => size };
}

it("shows the menu over the stopped world and keeps the hero in color", () => {
  const { term } = open();
  expect(term.toText()).toMatchSnapshot();
  expect(term.cellAt(60, 12)?.faded).toBeUndefined();
  expect(term.cellAt(61, 12)!.faded!).toBeLessThan(0.3);
  expect(term.cellAt(79, 1)!.faded!).toBe(1);
});

it("drains the color outward while it opens and stops the animation on exit", () => {
  let paint: ((progress: number | undefined) => void) | undefined;
  const cancel = vi.fn();
  const { term, stack } = open(
    {},
    {
      animate(callback) {
        paint = callback;
        return cancel;
      },
    },
  );
  expect(term.cellAt(79, 1)?.faded).toBe(0);
  paint?.(0.5);
  expect(term.cellAt(62, 12)!.faded!).toBeGreaterThan(0);
  expect(term.cellAt(1, 1)?.faded).toBe(0);
  paint?.(undefined);
  expect(term.cellAt(1, 1)?.faded).toBe(1);
  stack.handle({ type: "cancel" });
  expect(cancel).toHaveBeenCalledTimes(1);
});

it("copies the seed of the world by a click and says so for a moment", async () => {
  const copy = vi.fn(() => Promise.resolve());
  let expire: (() => void) | undefined;
  const { term, stack } = open(
    {},
    { seedCopying: { copy, schedule: (_ms, run) => ((expire = run), () => {}) } },
  );
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("Сид мира 4F2A-91C7"));
  stack.handle({ type: "pointer", kind: "click", cell: { x: 6, y: row } });
  expect(copy).toHaveBeenCalledWith("4F2A-91C7");
  await vi.waitFor(() => expect(term.toText()).toContain("Сид скопирован"));
  expire?.();
  stack.requestRender();
  expect(term.toText()).toContain("Сид мира 4F2A-91C7");
});

it("runs the items from the keyboard and the mouse", () => {
  const { term, stack, screen, actions, press } = open();
  press("south");
  stack.handle({ type: "confirm" });
  expect(actions.save).toHaveBeenCalledTimes(1);
  const lines = term.toText().split("\n");
  const row = (label: string) => lines.findIndex((line) => line.includes(label));
  stack.handle({ type: "pointer", kind: "click", cell: { x: 8, y: row("Загрузить") } });
  expect(actions.load).toHaveBeenCalledTimes(1);
  stack.handle({ type: "pointer", kind: "click", cell: { x: 8, y: row("Памятка") } });
  expect(actions.memo.open).toHaveBeenCalledTimes(1);
  stack.handle({ type: "openHelp" });
  expect(actions.help).toHaveBeenCalledTimes(1);
  stack.handle({ type: "cancel" });
  expect(stack.isTop(screen)).toBe(false);
});

it("changes the settings in place", () => {
  const { term, stack, screen, press, weather, size } = open();
  press("north", "north");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toMatchSnapshot();
  press("east");
  expect(size()).toBe(17);
  press("west", "west");
  expect(size()).toBe(15);
  press("south", "west");
  expect(weather.enabled).toBe(false);
  expect(term.toText()).toContain("◄ выкл ►");
  stack.handle({ type: "cancel" });
  expect(stack.isTop(screen)).toBe(true);
  expect(term.toText()).toContain("Вернуться в игру");
});

it("asks before leaving unsaved progress and leaves at once when nothing is lost", async () => {
  const unsaved = open();
  unsaved.press("north");
  unsaved.stack.handle({ type: "confirm" });
  expect(unsaved.actions.exit).not.toHaveBeenCalled();
  expect(unsaved.term.toText()).toMatchSnapshot();
  unsaved.stack.handle({ type: "confirm" });
  expect(unsaved.actions.saveAndExit).toHaveBeenCalledTimes(1);

  const kept = open({ kept: true });
  expect(kept.term.toText()).toContain("Всё сохранено");
  kept.press("north");
  kept.stack.handle({ type: "confirm" });
  expect(kept.actions.exit).toHaveBeenCalledTimes(1);

  const failing = open({}, { saveAndExit: () => Promise.reject(new Error("full")) });
  failing.press("north");
  failing.stack.handle({ type: "confirm" });
  failing.stack.handle({ type: "confirm" });
  await vi.waitFor(() => expect(failing.term.toText()).toContain("Хранилище"));
  expect(failing.stack.isTop(failing.screen)).toBe(true);
});
