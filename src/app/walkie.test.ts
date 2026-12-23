import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Game } from "../sim/game";
import { loadGame } from "../sim/game";
import { walkieCall } from "../sim/rules/walkie";
import { dialogView } from "../sim/dialog/dialog";
import { decodeSave, encodeSave } from "../sim/save/codec";
import saved51 from "../sim/save/examples/v51.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";

const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);
const factory = () => createDepotGame("walkie", { allowDevCommands: true });

const held = (game: Game) =>
  game.state.location.entities[actor]!.inventory!.items.find(
    ({ templateId }) => templateId === "item.walkie",
  );

function screenOf(game: Game) {
  const term = new MemoryTerminal(100, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const see = () => {
    stack.requestRender();
    return term.toText();
  };
  return { stack, see };
}

it("calls from the floor, answers when picked up, and can be talked to again", () => {
  const recording = recordGame(factory());
  const { game } = recording;
  game.execute({ type: "dev.teleport", actor, to: { x: 16, y: 8 } });
  const { stack, see } = screenOf(game);
  stack.handle({ type: "pickUp" });
  expect(held(game)).toBeDefined();
  expect(see()).toContain("Наконец-то. Кто это? Приём.");
  expect(see()).toContain("433,075");
  // The voice belongs to the device: the save keeps the conversation and who it goes through.
  const saved = decodeSave(encodeSave("walkie", game.snapshot()), depotContent);
  expect(saved.ok).toBe(true);
  if (saved.ok) {
    const loaded = loadGame(saved.value.snapshot, depotContent);
    expect(loaded.state.core.interaction).toEqual(game.state.core.interaction);
  }
  stack.handle({ type: "selectNumber", number: 1 });
  expect(see()).toContain("Смену сдать некому.");
  stack.handle({ type: "selectNumber", number: 3 });
  expect(game.state.core.interaction).toBeUndefined();
  expect(see()).not.toContain("433,075");
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("talks on while the hero walks, and trembles when put away with something new", () => {
  const game = factory();
  game.execute({ type: "dev.teleport", actor, to: { x: 16, y: 8 } });
  const { stack, see } = screenOf(game);
  stack.handle({ type: "pickUp" });
  expect(see()).toContain("цифры — ответить");
  const start = game.state.location.entities[actor]!.position!;
  const time = game.state.core.time;
  stack.handle({ type: "move", direction: "south" });
  expect(game.state.location.entities[actor]!.position).not.toEqual(start);
  expect(game.state.core.time).toBeGreaterThan(time);
  expect(game.state.core.interaction).toMatchObject({ kind: "dialog" });
  // Esc puts the walkie away; the voice is still there.
  stack.handle({ type: "cancel" });
  expect(see()).not.toContain("цифры — ответить");
  expect(game.state.core.interaction).toMatchObject({ kind: "dialog" });
  // An answer given another way stands for a new line: the walkie trembles above the status.
  const open = game.state.core.interaction;
  if (open?.kind === "dialog") {
    const subject = game.state.location.entities[actor];
    const view = dialogView(open, { state: game.state, content: depotContent, subject });
    game.execute({
      type: "dialogChoose",
      actor,
      node: open.nodeId,
      choice: view.choices[0]!.id,
    });
  }
  expect(see()).toMatch(/▐▌ рация/u);
  stack.handle({ type: "selectNumber", number: 1 });
  expect(see()).toContain("Смену сдать некому.");
  // Dropped, the walkie says no more.
  stack.handle({ type: "cancel" });
  game.execute({ type: "drop", actor, item: held(game)!.id });
  expect(game.state.core.interaction).toBeUndefined();
});

it("keeps a talk on the walkie put away while the Courier speaks face to face", () => {
  const game = factory();
  game.execute({ type: "dev.teleport", actor, to: { x: 16, y: 8 } });
  const { stack, see } = screenOf(game);
  stack.handle({ type: "pickUp" });
  const radio = game.state.core.interaction;
  expect(radio).toMatchObject({ kind: "dialog", dialogId: "dialog.walkie.depot" });
  // The keeper stands by the benches; walking into him starts a talk.
  game.execute({ type: "dev.teleport", actor, to: { x: 49, y: 16 } });
  stack.handle({ type: "move", direction: "east" });
  expect(see()).toContain("Рация в руках. Сначала уберите её (Esc).");
  expect(game.state.core.interaction).toEqual(radio);
  stack.handle({ type: "cancel" });
  stack.handle({ type: "move", direction: "east" });
  expect(game.state.core.interaction).toMatchObject({ dialogId: "dialog.depotKeeper" });
  expect(game.state.core.parkedTalk).toEqual(radio);
  expect(decodeSave(encodeSave("aside", game.snapshot()), depotContent).ok).toBe(true);
  game.execute({ type: "endInteraction", actor });
  expect(game.state.core.interaction).toEqual(radio);
  expect(game.state.core.parkedTalk).toBeUndefined();
});

it("gives only noise in another place and at another hour", () => {
  const game = factory();
  game.execute({ type: "dev.give", actor, templateId: "item.walkie", count: 1 });
  const call = () => walkieCall(depotContent, game.state, held(game))?.dialog;
  expect(call()).toBe("dialog.walkie.depot");
  game.execute({ type: "dev.goto", actor, location: "location.settlement" });
  game.execute({ type: "dev.setTime", actor, minute: 12 * 60 });
  expect(call()).toBeUndefined();
  expect(game.execute({ type: "callWalkie", actor, item: held(game)!.id })).toMatchObject({
    ok: false,
    reason: "command.walkieSilent",
  });
  game.execute({ type: "dev.setTime", actor, minute: 22 * 60 });
  expect(call()).toBe("dialog.walkie.pass");
});

it("forgets the channel of an old save, keeping the age of a gun and the new attribute", () => {
  const saved = decodeSave(saved51, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const game = loadGame(saved.value.snapshot, depotContent);
  expect(held(game)).not.toHaveProperty("channel");
  const hero = game.state.location.entities[actor]!;
  expect(hero.inventory!.items.at(-1)).toMatchObject({ templateId: "item.pistol", age: 62 });
  expect(hero.progression!.allocation).toEqual(["technique"]);
  for (const [from, to] of [
    ['"age": 62', '"age": 162'],
    ['"technique"', '"luck"'],
  ] as const) {
    const broken = saved51.replace(from, to);
    expect(broken).not.toBe(saved51);
    expect(decodeSave(broken, depotContent).ok).toBe(false);
  }
});
