import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { dialogView } from "../sim/dialog/dialog";
import type { Game } from "../sim/game";
import { loadGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);
const actor = 1;
const keeper = 11;
const factory = () => createDepotGame("people", { allowDevCommands: true });

function choose(game: Game, words: string) {
  const open = game.state.core.interaction;
  if (open?.kind !== "dialog") {
    throw new Error("no dialog");
  }
  const subject = game.state.location.entities[actor];
  const view = dialogView(open, { state: game.state, content: depotContent, subject });
  const choice = view.choices.find((entry) => text.t(entry.textKey).startsWith(words));
  if (!choice) {
    throw new Error(`no choice ${words}`);
  }
  const result = game.execute({
    type: "dialogChoose",
    actor,
    node: open.nodeId,
    choice: choice.id,
  });
  expect(result.ok).toBe(true);
  return result.ok ? result.events : [];
}

it("learns one fact about a person from words and another by Psi, and keeps them", () => {
  const recording = recordGame(factory());
  const { game } = recording;
  expect(game.state.location.entities[keeper]?.templateId).toBe("creature.depotKeeper");
  game.execute({ type: "dev.teleport", actor, to: { x: 49, y: 16 } });
  expect(game.execute({ type: "talk", actor, target: keeper }).ok).toBe(true);
  const learned = choose(game, "Сколько их?");
  expect(learned).toContainEqual(
    expect.objectContaining({ type: "factLearned", person: "person.keeper", fact: "boxes" }),
  );
  expect(choose(game, "Прислушаться")).toContainEqual(
    expect.objectContaining({ type: "factLearned", fact: "door" }),
  );
  expect(game.state.core.people).toEqual({ "person.keeper": ["boxes", "door"] });
  const saved = decodeSave(encodeSave("people", game.snapshot()), depotContent);
  expect(saved.ok).toBe(true);
  if (saved.ok) {
    expect(loadGame(saved.value.snapshot, depotContent).state.core.people).toEqual(
      game.state.core.people,
    );
  }
  const broken = encodeSave("people", game.snapshot()).replace(
    /("person\.keeper":\s*\[\s*"boxes",\s*)"door"/u,
    '$1"window"',
  );
  expect(broken).toContain('"window"');
  expect(decodeSave(broken, depotContent).ok).toBe(false);
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("shows the people in the book: a taped photo, the words in ink and Psi in purple", () => {
  const game = factory();
  game.execute({ type: "dev.teleport", actor, to: { x: 49, y: 16 } });
  game.execute({ type: "talk", actor, target: keeper });
  choose(game, "Сколько их?");
  choose(game, "Прислушаться");
  while (game.state.core.interaction) {
    const open = game.state.core.interaction;
    if (open.kind !== "dialog") {
      break;
    }
    const subject = game.state.location.entities[actor];
    const view = dialogView(open, { state: game.state, content: depotContent, subject });
    const last = view.choices.at(-1);
    if (!last) {
      break;
    }
    game.execute({ type: "dialogChoose", actor, node: open.nodeId, choice: last.id });
  }
  const term = new MemoryTerminal(110, 36);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openJournal" });
  for (let tab = 0; tab < 6 && !term.toText().includes("ЛЮДИ ─"); tab += 1) {
    stack.handle({ type: "switchPanel" });
  }
  expect(term.toText()).toContain("Старый склад");
  stack.handle({ type: "confirm" });
  const screen = term.toText();
  expect(screen).toContain("считает ящики на складе");
  expect(screen).toContain("Ящиков сорок.");
  expect(screen).toContain("Ждёт, что кто-то");
  expect(screen).toMatchSnapshot();
  const psi = screen.split("\n").findIndex((line) => line.includes("Ждёт, что кто-то"));
  const column = [...screen.split("\n")[psi]!].join("").indexOf("Ждёт");
  expect(term.cellAt(column, psi)?.fg).toBe("bookPsi");
});
