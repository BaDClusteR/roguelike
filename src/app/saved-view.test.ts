import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createGame } from "../sim/game";
import { asciiStart } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const text = createTranslator("ru", ruMessages, ruLexicon);

it("takes the color out of the far cells of a saved place, but not around the hero", () => {
  const start = asciiStart([`@${".".repeat(39)}`], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
  });
  start.location.explored.fill(1);
  const game = createGame({ start, content: depotContent, seed: "view" });
  const term = new MemoryTerminal(60, 9);
  const stack = new ScreenStack(term, (draw) => draw());
  createWorldScreen(stack, game, depotContent, text).still.draw(term, {
    x: 0,
    y: 0,
    width: 60,
    height: 9,
  });
  term.flush();
  const cells = Array.from({ length: 60 * 9 }, (_, index) =>
    term.cellAt(index % 60, Math.floor(index / 60)),
  );
  const at = cells.findIndex((cell) => cell?.ch === "@");
  expect(at).toBeGreaterThanOrEqual(0);
  expect(cells[at]?.faded).toBeUndefined();
  expect(cells[at + 1]?.faded).toBeLessThan(0.3);
  expect(cells[at + 25]?.faded).toBe(1);
});
