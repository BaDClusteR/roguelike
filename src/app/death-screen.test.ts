import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createGame } from "../sim/game";
import { asciiStart } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createDeathScreen } from "../ui/screens/death-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import type { Screen } from "../ui/screens/screen-stack";

const text = createTranslator("ru", ruMessages, ruLexicon);

function setup(motion: boolean) {
  const term = new MemoryTerminal(100, 30);
  const stack = new ScreenStack(term, (draw) => draw());
  const game = createGame({
    start: asciiStart(["@"], { "@": { tile: 0, creature: "creature.courier", player: true } }),
    content: depotContent,
    seed: "curtain",
  });
  const last: Screen = {
    onAction() {},
    render: (terminal) => terminal.put(50, 15, "Ж", "hero"),
  };
  let paint: ((ms: number | undefined) => void) | undefined;
  stack.push(last);
  stack.replace(
    createDeathScreen(stack, text, game, depotContent, {
      run(callback) {
        paint = callback;
        if (!motion) {
          callback(undefined);
        }
        return () => {};
      },
    }),
  );
  const at = (ms: number) => {
    paint?.(ms);
    stack.requestRender();
  };
  const dark = () =>
    term
      .cellAt(50, 15)
      ?.layers?.filter(({ color }) => color === "background")
      .at(-1)?.opacity ?? 0;
  return { term, stack, at, dark };
}

it("lets the game go out, keeps the dark for a moment and only then shows the last screen", () => {
  const { term, stack, at, dark } = setup(true);
  const summary = text.t("ui.death.summary");
  expect(term.cellAt(50, 15)?.ch).toBe("Ж");
  at(450);
  expect(term.cellAt(50, 15)?.ch).toBe("Ж");
  expect(dark()).toBeGreaterThan(0.3);
  expect(dark()).toBeLessThan(0.7);
  for (const ms of [950, 1250]) {
    at(ms);
    expect(dark()).toBe(1);
    expect(term.toText()).not.toContain(summary);
  }
  // Keys pressed in the last fight choose nothing in the dark.
  stack.handle({ type: "cancel" });
  at(1500);
  expect(term.toText()).toContain(summary);
  expect(term.toText()).toContain("▀▀▀▀▀ ▀   ▀ ▀▀▀▀▀");
  expect(dark()).toBeGreaterThan(0.7);
});

it("shows the last screen at once when motion is reduced", () => {
  const { term, dark } = setup(false);
  expect(term.toText()).toContain(text.t("ui.death.summary"));
  expect(dark()).toBeLessThan(1);
});
