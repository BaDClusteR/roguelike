import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import type { Command } from "../sim/commands/command";
import { parseDialog } from "../sim/dialog/parse";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { questSource } from "../sim/quests/progress";
import { decodeSave, encodeSave } from "../sim/save/codec";
import saved48 from "../sim/save/examples/v48.json?raw";
import saved49 from "../sim/save/examples/v49.json?raw";
import type { ContentRegistry } from "../sim/templates";
import { asciiStart } from "../sim/testing/scenario";

const actor = 1;
const quest = "quest.delivery";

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
  const game = createGame({ start, content, seed: "notes" });
  run(game, { actor, type: "talk", target: 2 });
  return { game, content, texts };
}

function run(game: Game, command: Command) {
  expect(game.execute(command)).toMatchObject({ ok: true });
}

const notes = (game: Game) =>
  game.state.core.quests?.[quest]?.entries.map(({ textKey, mark }) => [textKey, mark]);

const rumour = `
:hello
Связной? Ушёл ещё вчера.
start: delivery
write: delivery wait Подожду связного здесь.
* left Куда?

:left
К лаборатории.
fail: delivery wait
write: delivery lab Связного здесь нет. Говорят, он ушёл к лаборатории.
`;

it("writes notes of a quest in a talk and crosses out single ones", () => {
  const { game, content, texts } = talk(rumour);
  expect(texts["quest.delivery.lab"]).toContain("ушёл к лаборатории");
  const [first] = notes(game)!;
  expect(notes(game)).toEqual([first, ["quest.delivery.wait", undefined]]);
  run(game, { actor, type: "dialogChoose", node: "hello", choice: "left" });
  expect(game.state.core.quests?.[quest]?.status).toBe("active");
  expect(notes(game)!.slice(1)).toEqual([
    ["quest.delivery.wait", "failed"],
    ["quest.delivery.lab", undefined],
  ]);
  const saved = decodeSave(encodeSave("notes", game.snapshot()), content);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  expect(notes(loadGame(saved.value.snapshot, content))).toEqual(notes(game));
});

it("finishes a whole quest from a talk, and a note that is crossed out stays so", () => {
  const { game } = talk(`
:hello
Погоди.
start: delivery
write: delivery wait Подожду связного здесь.
fail: delivery wait
finish: delivery wait
* done Готово.

:done
finish: delivery
Спасибо.
`);
  run(game, { actor, type: "dialogChoose", node: "hello", choice: "done" });
  expect(game.state.core.quests?.[quest]?.status).toBe("done");
  expect(notes(game)).toContainEqual(["quest.delivery.wait", "failed"]);
  expect(notes(game)![0]![1]).toBe("done");
});

it.each([
  ["finish: delivery road extra", "expected a quest"],
  ["write: delivery", "expected a quest, a name for the note"],
  ["write: delivery lab Найти {name}.", "names in braces"],
  ["write: delivery lab Раз.\nwrite: delivery lab Два.", "already has words"],
])("explains a mistake in %j", (line, reason) => {
  const source = `:hello\nПривет.\n${line}\n`;
  expect(() => parseDialog("dialog.test", source, "dialog.dlg")).toThrow(reason);
});

it("reads crossed notes and the count of doors from a save, and older saves without them", () => {
  const saved = decodeSave(saved49, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { core } = saved.value.snapshot;
  expect(core.statistics.doors).toBe(3);
  expect(core.quests?.[quest]?.entries.map(({ mark }) => mark)).toEqual([
    "done",
    "failed",
    undefined,
  ]);
  expect(decodeSave(saved49.replace('"failed"', '"burnt"'), depotContent).ok).toBe(false);
  expect(decodeSave(saved48, depotContent)).toMatchObject({
    ok: true,
    value: { snapshot: { core: { statistics: { doors: 0 } } } },
  });
});

it("changes who gave a quest, where, and the words instead of them from a talk", () => {
  const { game, content, texts } = talk(`
:hello
Он ушёл, и мельница сгорела.
start: delivery
giver: delivery old Старик
place: delivery location.wastes.name
* lost А теперь?

:lost
Теперь ничего.
giver: delivery -
place: delivery -
about: delivery name пока только имя
`);
  const source = () => questSource(content.quests![quest]!, game.state.core.quests![quest]!);
  expect(texts["quest.delivery.old"]).toBe("Старик");
  expect(source()).toEqual({ giver: "quest.delivery.old", place: "location.wastes.name" });
  run(game, { actor, type: "dialogChoose", node: "hello", choice: "lost" });
  expect(texts["quest.delivery.name"]).toBe("пока только имя");
  expect(source()).toEqual({ words: "quest.delivery.name" });

  const saved = decodeSave(encodeSave("source", game.snapshot()), content);
  expect(saved.ok && saved.value.snapshot.core.quests).toEqual(game.state.core.quests);
  const broken = encodeSave("source", game.snapshot()).replace(
    /"words":\s*"quest\.delivery\.name"/u,
    '"words": 5',
  );
  expect(broken).toContain('"words": 5');
  expect(decodeSave(broken, content).ok).toBe(false);
});

it("points at a line about the source that makes no sense", () => {
  for (const [line, reason] of [
    ["giver: delivery", /expected a quest/u],
    ["place: delivery - Мельница", /expected a quest/u],
    ["about: delivery name {hero}", /braces/u],
  ] as const) {
    expect(() => parseDialog("dialog.settler", `:hello\nДа.\n${line}\n`, "dialog.dlg")).toThrow(
      reason,
    );
  }
});
