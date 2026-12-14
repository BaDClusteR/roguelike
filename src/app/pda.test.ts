import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { loadGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v38.json?raw";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createReadableScreen } from "../ui/screens/readable-screen";
import { ScreenStack } from "../ui/screens/screen-stack";

const text = createTranslator("ru", ruMessages, ruLexicon);

function open(rows = 28, save = fixture) {
  const decoded = decodeSave(save, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, depotContent);
  const term = new MemoryTerminal(80, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  function read() {
    expect(game.execute({ type: "read", actor: 1, target: 2 }).ok).toBe(true);
    stack.push(createReadableScreen(game, depotContent, text, (command) => game.execute(command)));
  }
  read();
  return { game, term, stack, read };
}

it("counts the owner in a group, shows a quote before the outgoing text and separates long gaps and dates", () => {
  const { term, game, stack } = open();
  expect(stack.showsCrt).toBe("pda");
  const rows = term.toText().split("\n");
  expect(rows[0]).toContain("КПК · Болт");
  expect(rows[0]).toContain("нет сети · заряд 4%");
  expect(rows[1]).toContain("ГРУППОВОЙ ЧАТ · 4 собеседника");
  expect(term.cellAt(rows[0]!.indexOf("нет сети"), 0)?.fg).toBe("terminalError");
  const outgoing = rows.findIndex((row) => row.includes("21:18"));
  expect(term.cellAt(9, outgoing)?.fg).toBe("hero");
  expect(
    term.cellAt(
      9,
      rows.findIndex((row) => row.includes("21:17")),
    )?.fg,
  ).toBe("tech");
  expect(term.cellAt(rows[outgoing]!.indexOf("›"), outgoing)?.fg).toBe("techMuted");
  expect(term.toText().indexOf("› Тут на полу")).toBeLessThan(
    term.toText().indexOf("Это мои гайки"),
  );
  expect(term.toText()).toMatchSnapshot();
  const saved = decodeSave(encodeSave("pda", game.snapshot()), depotContent);
  expect(saved.ok && saved.value.snapshot).toEqual(game.snapshot());
});

it("scrolls between fixed dividers, respects resize and closes via the key strip", () => {
  const { term, stack, game } = open(12);
  const first = term.toText();
  expect(term.cellAt(78, 3)?.ch).toBe("↑");
  expect(term.cellAt(78, 8)?.ch).toBe("↓");
  expect(first).not.toContain("01:33");
  stack.handle({ type: "move", direction: "south" });
  expect(term.toText()).not.toContain("··:··");
  stack.handle({ type: "pointer", kind: "move", dragFrom: { x: 78, y: 4 }, cell: { x: 78, y: 8 } });
  expect(term.toText()).toContain("01:33");
  expect(term.toText().split("\n").slice(0, 3)).toEqual(first.split("\n").slice(0, 3));
  term.resize(80, 35);
  expect(term.toText()).toContain("··:··");
  expect(term.cellAt(78, 3)?.ch).not.toBe("↑");
  stack.handle({ type: "pointer", kind: "click", cell: { x: 15, y: 33 } });
  expect(game.state.core.interaction).toBeUndefined();
});

it("keeps the same owner and charge on legacy devices across reads", () => {
  const legacy = fixture
    .replace('"saveVersion": 38', '"saveVersion": 37')
    .replace(/"device":\s*\{[^}]+\},/u, "");
  const { term, stack, read } = open(28, legacy);
  const first = term.toText();
  expect(first).toMatch(/КПК · Болт .*заряд \d+%/u);
  stack.handle({ type: "cancel" });
  read();
  expect(term.toText()).toEqual(first);
});

it("rejects invalid saved battery and skeleton states", () => {
  for (const bad of ['"charge": 0', '"charge": 21', '"charge": 1.5']) {
    expect(decodeSave(fixture.replace('"charge": 4', bad), depotContent).ok).toBe(false);
  }
  expect(
    decodeSave(fixture.replace('"skeleton": true', '"skeleton": "yes"'), depotContent).ok,
  ).toBe(false);
});
