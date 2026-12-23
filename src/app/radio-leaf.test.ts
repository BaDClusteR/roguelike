import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createRadioScreen } from "../ui/screens/radio-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);
const actor = 1;

function receiver(cols: number, rows: number) {
  const game = createDepotGame("leaf", { allowDevCommands: true });
  game.execute({ type: "dev.give", actor, templateId: "item.radio", count: 1 });
  game.execute({ type: "dev.setTime", actor, minute: 9 * 60 });
  const item = game.state.location.entities[actor]!.inventory!.items.at(-1)!.id;
  const at = (name: string) =>
    depotContent.radio.stations.find(({ id }) => id === `radio.${name}`)!.at;
  game.execute({ type: "tuneRadio", actor, item, band: "ultra", step: at("convoy") });
  game.execute({ type: "tuneRadio", actor, item, band: "long", step: at("weather") });
  game.execute({ type: "tuneRadio", actor, item, band: "long", step: 0 });
  const term = new MemoryTerminal(cols, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(
    createRadioScreen(stack, game, depotContent, text, {
      item,
      submit: (command) => game.execute(command),
    }),
  );
  return { game, stack, see: () => term.toText() };
}

it("keeps a leaf of the caught stations by the receiver and runs the pointer to the one chosen", () => {
  const { game, stack, see } = receiver(120, 34);
  expect(see()).toContain("Станции");
  expect(see()).toContain("УКВ 71,30 МГц");
  expect(see()).toContain("обоз");
  expect(see()).toContain("ДВ 234 кГц");
  expect(see()).toMatchSnapshot();
  stack.handle({ type: "switchPanel" });
  expect(see()).toContain("Enter туда");
  stack.handle({ type: "confirm" });
  // The first line is the convoy: the receiver goes over to its band and stands on it.
  expect(game.state.core.radio).toMatchObject({ band: "ultra", step: 106 });
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  expect(game.state.core.radio).toMatchObject({ band: "long", step: 42 });
  stack.handle({ type: "cancel" });
  expect(see()).not.toContain("Enter туда");
  expect(see()).toContain("Станции");
});

it("shows only a corner of the leaf on a small screen and lays it on top by Tab", () => {
  const { game, stack, see } = receiver(80, 25);
  expect(see()).not.toContain("Станции");
  expect(see()).toContain("◥ станции");
  stack.handle({ type: "switchPanel" });
  expect(see()).toContain("Станции");
  expect(see()).toMatchSnapshot();
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  expect(game.state.core.radio).toMatchObject({ band: "long", step: 42 });
  expect(see()).not.toContain("Станции");
});

it("points at the station under the mouse with a red arrow, in a book bent back on its spine", () => {
  const { stack, see } = receiver(120, 34);
  const rows = see().split("\n");
  const y = rows.findIndex((row) => row.includes("ДВ 234 кГц"));
  const x = rows[y]!.indexOf("ДВ 234 кГц");
  expect(rows[y]!.slice(x - 2, x)).not.toContain("→");
  stack.handle({ type: "pointer", kind: "move", cell: { x: x + 3, y } });
  const pointed = see().split("\n")[y]!;
  expect(pointed.slice(x - 2, x)).toContain("→");
  // The spine with its headbands runs along the leaf.
  expect(see()).toContain("▪");
  stack.handle({ type: "pointer", kind: "leave" });
  expect(
    see()
      .split("\n")
      [y]!.slice(x - 2, x),
  ).not.toContain("→");
});
