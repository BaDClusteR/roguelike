import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { recordGame } from "../dev/replay";
import { createGame, loadGame } from "../sim/game";
import { combatSummary } from "../sim/rules/combat";
import { fittingRefusal } from "../sim/rules/fittings";
import { heldGun, slotItem } from "../sim/rules/items";
import { weaponNoise } from "../sim/rules/noise";
import { decodeSave, encodeSave } from "../sim/save/codec";
import type { ItemInstance } from "../sim/state/items";
import { replayScenario } from "../sim/testing/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { asciiStart, stateHash } from "../sim/testing/scenario";

const actor = 1;

function setup(items: readonly ItemInstance[], seed = "fittings") {
  const start = asciiStart(["@....."], {
    "@": { tile: 0, player: true, creature: "creature.courier" },
    ".": { tile: 0 },
  });
  const hero = start.location.entities[actor]!;
  hero.inventory = { items: items.map((item) => ({ ...item })) };
  hero.equipment = { hand: 10 };
  return createGame({ start, content: depotContent, seed, allowDevCommands: true });
}

const pistol: ItemInstance = { id: 10, templateId: "item.pistol", count: 1, loaded: 6 };
const parts: readonly ItemInstance[] = [
  { id: 20, templateId: "item.silencer", count: 1 },
  { id: 21, templateId: "item.pistolMagazine", count: 1 },
  { id: 22, templateId: "item.machinePistolMagazine", count: 1 },
  { id: 23, templateId: "item.ammo", count: 10 },
];
const hero = (game: ReturnType<typeof setup>) => game.state.location.entities[actor]!;

it("screws parts onto a gun: a quieter, weaker shot and a magazine twice as long", () => {
  const game = setup([pistol, ...parts]);
  const before = heldGun(depotContent, hero(game))!.template.weapon;
  const loud = weaponNoise(depotContent, before)!;
  const strong = combatSummary(depotContent, hero(game)).maxDamage;
  expect(game.execute({ type: "fit", actor, item: 22, weapon: 10 })).toMatchObject({
    ok: false,
    reason: "command.doesNotFit",
  });
  expect(game.execute({ type: "fit", actor, item: 20, weapon: 10 }).ok).toBe(true);
  expect(game.execute({ type: "fit", actor, item: 21, weapon: 10 }).ok).toBe(true);
  const gun = slotItem(hero(game), "hand")!;
  expect(gun.fittings).toEqual(["item.silencer", "item.pistolMagazine"]);
  expect(hero(game).inventory!.items.some(({ id }) => id === 20 || id === 21)).toBe(false);
  const after = heldGun(depotContent, hero(game))!.template.weapon;
  expect(after.capacity).toBe(12);
  expect(weaponNoise(depotContent, after)).toBeLessThan(loud);
  expect(combatSummary(depotContent, hero(game)).maxDamage).toBe(strong - 1);
  expect(fittingRefusal(depotContent, gun, "item.silencer")).toBe("command.slotTaken");
  expect(game.execute({ type: "reload", actor }).ok).toBe(true);
  expect(slotItem(hero(game), "hand")!.loaded).toBe(12);
});

it("pours the rounds a short magazine cannot hold back into the bag", () => {
  const loaded = { ...pistol, loaded: 11, fittings: ["item.pistolMagazine"] } as const;
  const game = setup([loaded]);
  const result = game.execute({ type: "unfit", actor, weapon: 10, part: "item.pistolMagazine" });
  expect(result.ok && result.events[0]).toMatchObject({ type: "weaponUnfitted", spilled: 5 });
  const gun = slotItem(hero(game), "hand")!;
  expect(gun.loaded).toBe(6);
  expect(gun.fittings).toBeUndefined();
  const bag = hero(game).inventory!.items;
  expect(bag.find(({ templateId }) => templateId === "item.ammo")?.count).toBe(5);
  expect(bag.find(({ templateId }) => templateId === "item.pistolMagazine")?.count).toBe(1);
});

it("keeps the parts on a gun in a save and replays fitting alike", () => {
  const factory = (seed: string) => setup([pistol, ...parts], seed);
  const recording = recordGame(factory("fittings"));
  const { game } = recording;
  expect(game.execute({ type: "fit", actor, item: 21, weapon: 10 }).ok).toBe(true);
  expect(game.execute({ type: "reload", actor }).ok).toBe(true);
  const decoded = decodeSave(encodeSave("fittings", game.snapshot()), depotContent);
  expect(decoded.ok).toBe(true);
  const restored = loadGame(decoded.ok ? decoded.value.snapshot : game.snapshot(), depotContent);
  expect(slotItem(restored.state.location.entities[actor]!, "hand")).toEqual(
    slotItem(hero(game), "hand"),
  );
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("puts a part on the gun the player picks and takes it off from the gun's card", () => {
  const text = createTranslator("ru", ruMessages, ruLexicon);
  const game = setup([
    pistol,
    { id: 11, templateId: "item.pistol", count: 1 },
    { id: 12, templateId: "item.revolver", count: 1 },
    ...parts.slice(0, 2),
  ]);
  const term = new MemoryTerminal(120, 40);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openInventory" });
  const reach = (found: () => boolean, direction: "north" | "south") => {
    for (let step = 0; step < 12 && !found(); step += 1) {
      stack.handle({ type: "move", direction });
    }
    expect(found()).toBe(true);
  };
  reach(() => /›\d+ Глушитель/u.test(term.toText()), "south");
  expect(term.toText()).toContain("Подходит к пистолету и");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Куда поставить глушитель?");
  expect(term.toText()).toMatchSnapshot("choice");
  expect(term.toText()).toMatch(/3 +Револьвер +не подходит: ствол без резьбы/u);
  // The revolver is passed over by the cursor and not taken by its number.
  stack.handle({ type: "move", direction: "north" });
  expect(term.toText()).toContain("›2  Пистолет");
  stack.handle({ type: "selectNumber", number: 3 });
  expect(term.toText()).toContain("Куда поставить глушитель?");
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  const spare = hero(game).inventory!.items.find(({ id }) => id === 11)!;
  expect(spare.fittings).toEqual(["item.silencer"]);
  expect(slotItem(hero(game), "hand")!.fittings).toBeUndefined();
  expect(term.toText()).toContain("Навесы: глушитель");
  expect(term.toText()).toMatch(/Пистолет с глушителем +1/u);
  expect(term.toText()).toContain("Глушитель гасит звук");
  expect(term.toText()).toContain("Tab — навесы");
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toMatch(/› Глушитель +Enter — снять/u);
  expect(term.toText()).toMatchSnapshot("card");
  stack.handle({ type: "confirm" });
  expect(hero(game).inventory!.items.find(({ id }) => id === 11)!.fittings).toBeUndefined();
  expect(
    hero(game).inventory!.items.find(({ templateId }) => templateId === "item.silencer")?.count,
  ).toBe(1);
});

it("shows the longer magazine in the status line under the map", () => {
  const text = createTranslator("ru", ruMessages, ruLexicon);
  const game = setup([pistol, ...parts]);
  const term = new MemoryTerminal(120, 40);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  expect(term.toText()).toContain("6/6");
  expect(game.execute({ type: "fit", actor, item: 21, weapon: 10 }).ok).toBe(true);
  stack.requestRender();
  expect(term.toText()).toContain("6/12");
});

it("puts a part on by the number of the gun and counts the parts in the list", () => {
  const text = createTranslator("ru", ruMessages, ruLexicon);
  const game = setup([{ ...pistol, fittings: ["item.pistolMagazine"] }, parts[0]!]);
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openInventory" });
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toMatch(/›1 +Пистолет +в руках, с длинным магазином/u);
  stack.handle({ type: "selectNumber", number: 1 });
  expect(slotItem(hero(game), "hand")!.fittings).toHaveLength(2);
  expect(term.toText()).toMatch(/Пистолет 2 навеса +в руках/u);
  // On a small card the parts take the room of what they do not change.
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toMatch(/› Длинный магазин/u);
  expect(term.toText()).not.toContain("Перезарядка");
  expect(term.toText()).toMatchSnapshot("small card");
});
