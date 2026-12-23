import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { guideFlags } from "../content/guide";
import { recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Point } from "../sim/core/geometry";
import { dialogView } from "../sim/dialog/dialog";
import type { Game } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { scriptText } from "../ui/script-text";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);
const actor = 1;
const factory = () => createDepotGame("guide", { allowDevCommands: true });

function run(game: Game, command: Parameters<Game["execute"]>[0]) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(`${command.type}: ${result.reason}`);
  }
  return result.events;
}

const hero = (game: Game) => game.state.location.entities[actor]!;

function talk(game: Game) {
  const open = game.state.core.interaction;
  if (open?.kind !== "dialog") {
    return undefined;
  }
  const view = dialogView(open, { state: game.state, content: depotContent, subject: hero(game) });
  return {
    node: open.nodeId,
    lines: view.lines.map((line) => scriptText(text, depotContent, game.state, line)),
    choices: view.choices.map((line) => scriptText(text, depotContent, game.state, line)),
  };
}

function answer(game: Game, words: string) {
  const open = game.state.core.interaction;
  if (open?.kind !== "dialog") {
    throw new Error("no dialog");
  }
  const view = dialogView(open, { state: game.state, content: depotContent, subject: hero(game) });
  const choice = view.choices.find(({ textKey }) => text.t(textKey).startsWith(words));
  if (!choice) {
    throw new Error(`no reply «${words}» in ${open.nodeId}`);
  }
  return run(game, { type: "dialogChoose", actor, node: open.nodeId, choice: choice.id });
}

const go = (game: Game, to: Point) => run(game, { type: "dev.teleport", actor, to });

function pickUp(game: Game, templateId: string) {
  const at = hero(game).position!;
  const item = Object.values(game.state.location.entities).find(
    (entity) =>
      entity.item?.templateId === templateId &&
      entity.position?.x === at.x &&
      entity.position?.y === at.y,
  );
  if (!item) {
    throw new Error(`no ${templateId} underfoot`);
  }
  return run(game, { type: "pickUp", actor, item: item.id });
}

const walkieId = (game: Game) =>
  hero(game).inventory!.items.find(({ templateId }) => templateId === "item.walkie")!.id;

it("walks the security wing with a voice in the walkie, frees Gleb and brings him to the fire", () => {
  const recording = recordGame(factory());
  const { game } = recording;
  run(game, { type: "dev.goto", actor, location: "location.securityWing" });
  expect(game.state.location.lighting).toBe("dark");
  go(game, { x: 4, y: 10 });
  pickUp(game, "item.walkie");
  run(game, { type: "callWalkie", actor, item: walkieId(game) });
  expect(talk(game)?.lines).toEqual(["Есть кто? Слышу шаги. Приём."]);
  answer(game, "Где ты?");
  answer(game, "Понял, иду.");
  // The voice waits: no replies, and the talk stays open while the Courier walks.
  expect(talk(game)).toMatchObject({ node: "go", choices: [] });

  // Running ahead past the breaker: the keypad door speaks up by itself, in the dark.
  go(game, { x: 18, y: 10 });
  expect(talk(game)?.node).toBe("atCode");
  expect(talk(game)?.lines[0]).toMatch(/^Темно\? Кнопки на ощупь найдёшь\. Код \d{4}\.$/u);
  answer(game, "Понял.");

  go(game, { x: 14, y: 9 });
  go(game, { x: 14, y: 7 });
  expect(talk(game)?.node).toBe("atBreaker");
  go(game, { x: 12, y: 2 });
  run(game, { type: "interact", actor, target: { x: 12, y: 1 } });
  expect(game.state.location.lighting).toBe("lit");
  expect(talk(game)?.node).toBe("lit");

  // The keypad: the code the voice said opens it.
  const code = String(game.state.core.flags?.["securityWing.door"]);
  expect(talk(game)?.lines[0]).toContain(`Код ${code}.`);
  go(game, { x: 19, y: 10 });
  expect(game.execute({ type: "interact", actor, target: { x: 20, y: 10 } }).ok).toBe(true);
  const keypad = game.state.core.interaction;
  expect(keypad?.kind).toBe("keypad");
  for (const digit of code) {
    run(game, { type: "keypadPress", actor, digit: Number(digit) });
  }
  run(game, { type: "keypadSubmit", actor });
  const door = (x: number, y: number) =>
    game.state.location.doors?.[x + y * game.state.location.width];
  expect(door(20, 10)?.locked).toBeFalsy();
  // The keypad only set the talk aside: closed, it gives the walkie back.
  run(game, { type: "endInteraction", actor });
  expect(talk(game)?.node).toBe("lit");

  go(game, { x: 22, y: 10 });
  expect(talk(game)?.node).toBe("pastCode");
  answer(game, "Понял, иду.");
  go(game, { x: 25, y: 13 });
  expect(talk(game)?.lines[0]).toContain("А ведь я с ним за соседними столами работал.");
  answer(game, "Мне жаль.");
  go(game, { x: 26, y: 16 });
  pickUp(game, "item.securityPass");
  expect(talk(game)?.node).toBe("pass");

  go(game, { x: 31, y: 10 });
  run(game, { type: "interact", actor, target: { x: 32, y: 10 } });
  expect(door(32, 10)?.locked).toBeFalsy();
  expect(talk(game)?.node).toBe("passed");
  const rats = () =>
    Object.values(game.state.location.entities).filter(
      ({ templateId }) => templateId === "creature.rat",
    ).length;
  go(game, { x: 33, y: 10 });
  expect(rats()).toBe(2);
  expect(talk(game)?.node).toBe("camera");
  run(game, { type: "dev.teleport", actor, to: { x: 38, y: 9 } });
  expect(talk(game)?.node).toBe("lever");
  run(game, { type: "interact", actor, target: { x: 38, y: 8 } });
  expect(door(40, 8)?.locked).toBeFalsy();
  expect(talk(game)).toMatchObject({ node: "freed", choices: ["Вижу тебя. Конец связи."] });
  // Not answered: the Courier walks into the doorway, sees Gleb, and the walkie falls silent.
  go(game, { x: 40, y: 8 });
  expect(game.state.core.interaction).toBeUndefined();
  expect(game.state.core.flags?.["guide.seen"]).toBe(true);
  const set = game.state.location.entities[actor]!.inventory!.items.find(
    ({ templateId }) => templateId === "item.walkie",
  )!;
  expect(game.execute({ type: "callWalkie", actor, item: set.id })).toMatchObject({
    ok: false,
    reason: "command.walkieSilent",
  });

  // Face to face: Gleb goes along.
  const gleb = Object.values(game.state.location.entities).find(({ tag }) => tag === "guide.gleb")!;
  go(game, { x: 40, y: 5 });
  run(game, { type: "talk", actor, target: gleb.id });
  answer(game, "Пошли отсюда.");
  // Joined in the middle of a sentence: the save keeps the talk with him.
  expect(decodeSave(encodeSave("x", game.snapshot()), depotContent).ok).toBe(true);
  run(game, { type: "endInteraction", actor });
  expect(gleb.companion?.leaderId).toBe(actor);
  expect(game.state.core.flags?.["guide.joined"]).toBe(true);

  const saved = decodeSave(encodeSave("wing", game.snapshot()), depotContent);
  expect(saved.ok).toBe(true);

  // At the Pass he leaves the party and sits down by the fire, next to Vera and Ilya.
  run(game, { type: "dev.goto", actor, location: "location.settlement" });
  const settled = Object.values(game.state.location.entities).find(
    ({ tag }) => tag === "guide.gleb",
  );
  expect(settled).toBeDefined();
  expect(settled?.companion).toBeUndefined();
  expect(settled?.activity).toBe("sit");
  expect(game.state.core.flags?.[guideFlags.home]).toBe(true);
  // He walks to his seat first: nobody sits down on the way in.
  const path: string[] = [];
  for (let turn = 0; turn < 20; turn += 1) {
    run(game, { type: "wait", actor });
    path.push(`${settled?.position?.x},${settled?.position?.y}`);
  }
  expect(path.at(-1)).toBe("7,10");
  // His seat is by the fire, between Vera and Ilya, and not where anybody comes in.
  expect(settled?.brain?.memory.post).toEqual({ x: 7, y: 10 });
  expect(game.state.core.world?.npcs?.["guide.gleb"]?.home).toBe("location.settlement");
  expect(decodeSave(encodeSave("home", game.snapshot()), depotContent).ok).toBe(true);
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("leaves the strip without replies while the voice waits, and gives them in the right room", () => {
  const game = factory();
  run(game, { type: "dev.goto", actor, location: "location.securityWing" });
  go(game, { x: 4, y: 10 });
  const term = new MemoryTerminal(100, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const see = () => {
    stack.requestRender();
    return term.toText();
  };
  stack.handle({ type: "pickUp" });
  expect(see()).toContain("Есть кто? Слышу шаги. Приём.");
  stack.handle({ type: "selectNumber", number: 2 });
  stack.handle({ type: "selectNumber", number: 1 });
  expect(see()).toContain("Жду. Рацию не роняй.");
  expect(see()).toContain("стрелки — идти   Esc — убрать рацию");
  expect(see()).not.toContain("цифры — ответить");
  expect(see()).toMatchSnapshot("waiting");
  go(game, { x: 14, y: 9 });
  go(game, { x: 14, y: 7 });
  expect(see()).toContain("Видишь рубильник на стене?");
});
