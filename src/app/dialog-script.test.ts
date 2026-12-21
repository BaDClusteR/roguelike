import { expect, it } from "vitest";
import { dialogSources } from "../content/characters";
import { walkieSources } from "../content/walkie";
import { chatterSources } from "../content/chatter";
import guide from "../content/characters/README.md?raw";
import { depotContent } from "../content/depot";
import { depotWorld } from "../content/world";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { parseDialog } from "../sim/dialog/parse";
import { validateDialogSource } from "../sim/dialog/validate";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { ammoAvailable } from "../sim/rules/items";
import { decodeSave, encodeSave } from "../sim/save/codec";
import saved45 from "../sim/save/examples/v45.json?raw";
import { asciiStart } from "../sim/testing/scenario";
import type { ContentRegistry } from "../sim/templates";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const hero = { actor: 1 } as const;

function talk(source: string) {
  const { dialog, texts } = parseDialog("dialog.settler", source, "dialog.dlg");
  const content: ContentRegistry = {
    ...depotContent,
    dialogs: { ...depotContent.dialogs, "dialog.settler": dialog },
  };
  const start = asciiStart(["@s", ".."], {
    ".": { tile: 0 },
    "@": { tile: 0, creature: "creature.courier", player: true },
    s: { tile: 0, creature: "creature.settler" },
  });
  const game = createGame({ start, content, seed: "script", allowDevCommands: true });
  const text = createTranslator("ru", { ...ruMessages, ...texts }, ruLexicon);
  run(game, { ...hero, type: "talk", target: 2 });
  return { game, content, text };
}

function run(game: Game, command: Command) {
  expect(game.execute(command), JSON.stringify(command)).toMatchObject({ ok: true });
}
const reply = (game: Game, choice: string) => {
  const { interaction } = game.state.core;
  run(game, {
    ...hero,
    type: "dialogChoose",
    node: interaction?.kind === "dialog" ? interaction.nodeId : "",
    choice,
  });
};
function shown(game: Game, content: ContentRegistry, text: ReturnType<typeof createTranslator>) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  return term.toText();
}

const doctor = `
:hello
Снова в дорогу?
if: !global.doctorGaveFreeMedkit
  give: item.medkit 2
  set: global.doctorGaveFreeMedkit
  Вот тебе две аптечки в дорогу.
else:
  Аптечек больше нет.

if: item.medkit >= 2 and (quest.delivery == unstarted or global.never)
  * mission Есть поручение для курьера?

:mission
Да, есть одно.
start: delivery
`;

it("runs a place once, remembers what was said and offers a way out", () => {
  const { game, content, text } = talk(doctor);
  const items = () => ammoAvailable(game.state.location.entities[1]!, "item.medkit");
  expect(items()).toBe(2);
  // The variable is already set, but the conversation does not turn into the other branch.
  const before = shown(game, content, text);
  expect(before).toContain("Вот тебе две аптечки в дорогу.");
  expect(before).not.toContain("Аптечек больше нет.");
  expect(before).toContain("До встречи.");
  const saved = decodeSave(encodeSave("talk", game.snapshot()), content);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  expect(shown(loadGame(saved.value.snapshot, content), content, text)).toBe(before);
  expect(items()).toBe(2);
  reply(game, "mission");
  expect(game.state.core.quests?.["quest.delivery"]?.status).toBe("active");
  expect(shown(game, content, text)).toContain("Вот тебе две аптечки в дорогу.");
  reply(game, "bye");
  expect(game.state.core.interaction).toBeUndefined();
  run(game, { ...hero, type: "talk", target: 2 });
  expect(shown(game, content, text)).toContain("Аптечек больше нет.");
  expect(items()).toBe(2);
});

it("jumps between places, stops at a failed command and ends where nothing is said", () => {
  const { game, content, text } = talk(`
:hello
Погоди.
goto: next

:next
Теперь слушай.
* pay Держи.
* quiet Молчу.

:pay
take: item.token 5
give: item.medkit
Спасибо.

:quiet
set: global.keptQuiet
`);
  expect(game.state.core.interaction).toMatchObject({
    nodeId: "next",
    lines: ["hello.1", "next.1"],
    choices: ["pay", "quiet", "bye"],
  });
  const screen = shown(game, content, text);
  expect(screen.indexOf("Погоди.")).toBeLessThan(screen.indexOf("Теперь слушай."));
  const other = talk(
    ":hello\nПривет.\n* pay Держи.\n\n:pay\ntake: item.token 5\ngive: item.medkit\n",
  );
  reply(other.game, "pay");
  expect(ammoAvailable(other.game.state.location.entities[1]!, "item.medkit")).toBe(0);
  expect(other.game.state.core.interaction).toBeUndefined();
  reply(game, "quiet");
  expect(game.state.core.interaction).toBeUndefined();
  expect(game.state.core.flags).toMatchObject({ keptQuiet: true });
});

it("points at the line that mentions something that does not exist", () => {
  const text = createTranslator("ru", ruMessages, ruLexicon);
  const check = (source: string) => () => {
    const { sources, texts } = parseDialog("dialog.medic", source, "medic/dialog.dlg");
    validateDialogSource(depotContent, { sources }, (key) => key in texts || text.has(key));
  };
  expect(check(":hello\nДержи {item.medkit:acc}.\ngive: item.medkit")).not.toThrow();
  expect(check(":hello\nПривет\ngive: item.medkitt")).toThrow("medic/dialog.dlg:3:");
  expect(check(":hello\nДержи {item.medkitt:acc}.")).toThrow("medic/dialog.dlg:2:");
  expect(check(":hello\nНас ждёт {location.waste}.")).toThrow("medic/dialog.dlg:2:");
  expect(check(":hello\nif: global.a\n  Да\nelse if: quest.delivery == rod\n  Нет")).toThrow(
    "medic/dialog.dlg:4:",
  );
  expect(() =>
    validateDialogSource(
      depotContent,
      { sources: [...dialogSources, ...chatterSources, ...walkieSources] },
      (key) => text.has(key),
    ),
  ).not.toThrow();
});

it("keeps the examples of the author guide working", () => {
  const examples = [...guide.matchAll(/```\n([\s\S]*?)```/gu)].map(([, source = ""]) => source);
  expect(examples).toHaveLength(6);
  for (const source of examples) {
    expect(() => parseDialog("dialog.guide", source, "README.md")).not.toThrow();
  }
});

it("opens the version forty-five example in the middle of a conversation", () => {
  const saved = decodeSave(saved45, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const game = loadGame(saved.value.snapshot, depotContent);
  expect(game.state.core.interaction).toMatchObject({
    nodeId: "blood",
    lines: ["blood.1", "blood.2", "blood.3"],
    history: [{ node: "hello", choice: "blood", lines: ["hello.2", "hello.3"] }],
  });
  reply(game, "search");
});

it("sets every global variable that some condition asks about", () => {
  const read = new Set<string>();
  const written = new Set<string>();
  function visit(value: unknown): void {
    if (!value || typeof value !== "object") {
      return;
    }
    const { type, key } = value as { type?: unknown; key?: unknown };
    if (type === "flag") {
      read.add(String(key));
    } else if (type === "setFlag") {
      written.add(String(key));
    }
    Object.values(value).forEach(visit);
  }
  visit(depotContent);
  visit(depotWorld);
  // Nothing opens the lockers that were never used: that is the point of them.
  written.add("facility.unusedLockerOpen");
  expect([...read].filter((key) => !written.has(key))).toEqual([]);
});
