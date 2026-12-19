import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createGame, loadGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { asciiStart } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const text = createTranslator("ru", ruMessages, ruLexicon);

function searched() {
  const start = asciiStart(["....", ".@..", "...."], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
  });
  start.location.entities[50] = {
    id: 50,
    object: "object.staffLocker",
    position: { x: 2, y: 1 },
    container: true,
    inventory: {
      items: [
        { id: 51, templateId: "item.medkit", count: 1 },
        {
          id: 52,
          templateId: content.traces!.materials.papers.paper,
          count: 1,
          readable: { id: "test.desk", template: "sceneDesk" },
        },
      ],
    },
  };
  const game = createGame({ content, start, seed: "reading" });
  const term = new MemoryTerminal(100, 30);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  stack.handle({ type: "move", direction: "east" });
  return { game, term, stack };
}

it("reads a paper with one key in the middle of a search and goes on from the same line", () => {
  const { game, term, stack } = searched();
  expect(term.toText()).not.toContain("X — прочитать");
  stack.handle({ type: "move", direction: "south" });
  expect(term.toText()).toContain("X — прочитать");
  const time = game.state.core.time;
  stack.handle({ type: "inspect" });
  expect(game.state.core.interaction).toMatchObject({
    kind: "readable",
    from: { kind: "transfer", npcId: 50 },
  });
  expect(term.toText()).toContain("СПИСОК ДЕЛ НА ЗАВТРА");

  const saved = decodeSave(encodeSave("reading", game.snapshot()), content);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const loaded = loadGame(saved.value.snapshot, content);
  expect(loaded.execute({ type: "endInteraction", actor: 1 }).ok).toBe(true);
  expect(loaded.state.core.interaction).toEqual({ kind: "transfer", npcId: 50 });

  stack.handle({ type: "cancel" });
  expect(game.state.core.interaction).toEqual({ kind: "transfer", npcId: 50 });
  expect(game.state.core.time).toBe(time);
  expect(term.toText()).toContain("X — прочитать");
  stack.handle({ type: "cancel" });
  expect(game.state.core.interaction).toBeUndefined();
  expect(term.toText()).toContain("@");
});

it("does not let a save lie about the search under the paper", () => {
  const { game, stack } = searched();
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "inspect" });
  const snapshot = game.snapshot();
  const core = {
    ...snapshot.core,
    interaction: { ...snapshot.core.interaction, from: { kind: "transfer", npcId: 51 } },
  };
  expect(decodeSave(encodeSave("broken", { ...snapshot, core } as never), content).ok).toBe(false);
});
