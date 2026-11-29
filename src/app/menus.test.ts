import { expect, it, vi } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruMessages } from "../locale/ru/messages";
import { createFontSettings } from "../ui/font-settings";
import type { InputAction } from "../ui/input/input";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createMainMenu } from "../ui/screens/menus";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages);

function setupMenu(cols = 80, rows = 25) {
  const term = new MemoryTerminal(cols, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  const storage = { readFontSize: () => 16, writeFontSize: vi.fn() };
  const font = createFontSettings(storage, vi.fn());
  stack.push(
    createMainMenu(stack, text, font, () =>
      createWorldScreen(stack, createDepotGame(), depotContent, text),
    ),
  );
  const send = (action: InputAction) => stack.handle(action);
  return { term, stack, storage, send };
}

it.each([
  [80, 25],
  [120, 40],
])("centers the main menu in a %s × %s grid", (cols, rows) => {
  const { term } = setupMenu(cols, rows);
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot("colors");
});

it("skips unavailable items and updates the saved font size from settings", () => {
  const { term, send, storage } = setupMenu();
  send({ type: "pointer", kind: "click", cell: { x: 30, y: 12 } });
  expect(term.toText()).toContain(`› ${text.t("ui.menu.newGame")}`);

  send({ type: "move", direction: "south" });
  expect(term.toText()).toContain(`› ${text.t("ui.menu.settings")}`);
  send({ type: "confirm" });
  expect(term.toText()).toContain(`${text.t("ui.settings.fontSize")}`);
  expect(term.toText()).toContain("16 px");
  send({ type: "move", direction: "east" });
  expect(term.toText()).toContain("17 px");
  send({ type: "pointer", kind: "click", cell: { x: 42, y: 11 } });
  expect(term.toText()).toContain("16 px");
  expect(storage.writeFontSize.mock.calls).toEqual([[17], [16]]);
  send({ type: "cancel" });
  expect(term.toText()).toContain(`› ${text.t("ui.menu.settings")}`);
});

it("opens the world by mouse and starts a fresh game after returning to the menu", () => {
  const { term, send } = setupMenu();
  const open = () => send({ type: "pointer", kind: "click", cell: { x: 30, y: 11 } });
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
