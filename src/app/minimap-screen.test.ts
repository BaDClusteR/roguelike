import { expect, it } from "vitest";
import { depot, depotContent } from "../content/depot";
import { depotWorld } from "../content/world";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { cellIndex } from "../sim/core/grid";
import { createGame } from "../sim/game";
import type { Game } from "../sim/game";
import { asciiStart } from "../sim/testing/scenario";
import { buildStart } from "../sim/world/build-location";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const text = createTranslator("ru", ruMessages, ruLexicon);

function makeScreen(game: Game, halves = true) {
  const term = new MemoryTerminal(80, 25, halves);
  const stack = new ScreenStack(term, (draw) => draw());
  const world = createWorldScreen(stack, game, depotContent, text);
  stack.push(world);
  stack.handle({ type: "openMinimap" });
  return { term, stack, world };
}

it("opens the whole minimap, distinguishes cell halves on hover and closes without advancing time", () => {
  const game = createGame({
    content: depotContent,
    seed: "small-minimap",
    start: asciiStart(
      ["#######", "#@.+..#", "#.....#", "#######"],
      {
        "@": { tile: 0, player: true, creature: "creature.courier" },
        ".": { tile: 0 },
        "#": { tile: 1 },
        "+": { tile: 7 },
      },
      "location.depot",
    ),
  });
  const { term, stack, world } = makeScreen(game);
  expect(term.toText()).toContain("МИНИ-КАРТА · СТАРЫЙ СКЛАД");
  expect(term.toText()).toContain("1:1");
  expect(term.toText()).toMatchSnapshot("small location");
  expect(term.toColorMap()).toMatchSnapshot("small location colors");
  stack.handle({ type: "pointer", kind: "move", cell: { x: 37, y: 11 } });
  expect(term.toText()).toContain("Стена");
  stack.handle({ type: "pointer", kind: "move", cell: { x: 37, y: 11, lowerHalf: true } });
  expect(term.toText()).toContain("Курьер");
  stack.handle({ type: "pointer", kind: "leave" });
  expect(term.toText()).not.toContain("Курьер");
  stack.handle({ type: "openMinimap" });
  expect(stack.isTop(world)).toBe(true);

  const fallback = makeScreen(game, false);
  expect(fallback.term.toText()).toContain("█");
  expect(fallback.term.toText()).not.toContain("▀");
  fallback.stack.handle({ type: "cancel" });
  expect(fallback.stack.isTop(fallback.world)).toBe(true);
  expect(game.state.core.time).toBe(0);
});

it("redraws a large cave after resize and shows discovered locations on the atlas", () => {
  const game = createGame({
    content: depotContent,
    seed: "minimap-world",
    start: buildStart(depot),
    world: depotWorld.map((location) =>
      location.id === "location.cave.3" && location.source.kind === "caves"
        ? { ...location, source: { ...location.source, width: 200, height: 90 } }
        : location,
    ),
    allowDevCommands: true,
  });
  expect(game.execute({ type: "dev.goto", actor: 1, location: "location.cave.3" }).ok).toBe(true);
  expect(game.execute({ type: "dev.reveal", actor: 1 }).ok).toBe(true);
  const { term, stack } = makeScreen(game);
  expect(term.toText()).toContain("1:3");
  expect(term.toText()).toMatchSnapshot("large cave");
  term.resize(160, 50);
  expect(term.toText()).toContain("1:2");
  expect(term.toColorMap()).toContain("hero/");
  stack.handle({ type: "cancel" });
  expect(game.execute({ type: "dev.goto", actor: 1, location: "location.overworld" }).ok).toBe(
    true,
  );
  term.resize(80, 25);
  stack.handle({ type: "openMinimap" });
  expect(term.toText()).toContain("МИНИ-КАРТА · ГЛОБАЛЬНАЯ КАРТА");
  const { core, location } = game.state;
  const cave = core.world!.sites!["site.cave"]!;
  expect(cave.known).toBeUndefined();
  expect(location.explored[cellIndex(cave.position, location.width)]).toBe(0);
  const hoverCave = {
    type: "pointer",
    kind: "move",
    cell: {
      x: Math.floor((term.cols - location.width) / 2) + cave.position.x,
      y:
        Math.floor((term.rows - Math.ceil(location.height / 2)) / 2) +
        Math.floor(cave.position.y / 2),
      lowerHalf: cave.position.y % 2 === 1 ? true : undefined,
    },
  } as const;
  stack.handle(hoverCave);
  expect(term.toText()).not.toContain("Пещеры · уровень 1");
  expect(game.execute({ type: "dev.revealSites", actor: 1 }).ok).toBe(true);
  stack.handle(hoverCave);
  expect(term.toText()).toContain("Пещеры · уровень 1");
  stack.handle({ type: "pointer", kind: "leave" });
  expect(term.toText()).toMatchSnapshot("atlas");
  expect(term.toColorMap()).toMatchSnapshot("atlas colors");
});
