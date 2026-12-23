import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createGame } from "../sim/game";
import { cureToUse, foodToEat } from "../sim/rules/provisions";
import type { ItemStack, ItemTemplateId } from "../sim/state/items";
import type { Actor } from "../sim/state/state";
import type { ContentRegistry } from "../sim/templates";
import { asciiStart } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);
const can = depotContent.items!["item.cannedFood"]!;
const filling = (id: ItemTemplateId, share: number) => ({
  ...can,
  id,
  use: { time: 100, satiety: Math.round(depotContent.needs!.satiety.maximum * share), effects: [] },
});
const content: ContentRegistry = {
  ...depotContent,
  items: {
    ...depotContent.items,
    "item.crumb": filling("item.crumb", 0.05),
    "item.feast": filling("item.feast", 0.6),
  },
};

function setup(items: readonly ItemStack[], change?: (hero: Actor) => void) {
  const start = asciiStart(["#####", "#.@.#", "#####"], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
    "#": { tile: 1 },
  });
  start.location.lighting = "dark";
  start.location.entities[actor]!.inventory = {
    items: items.map((item, index) => ({ ...item, id: 100 + index })),
  };
  change?.(start.location.entities[actor] as Actor);
  const game = createGame({ start, content, seed: "provisions", allowDevCommands: true });
  const term = new MemoryTerminal(100, 30);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  const hero = () => game.state.location.entities[actor] as Actor;
  return { game, term, stack, hero };
}
const one = (templateId: ItemTemplateId): ItemStack => ({ templateId, count: 1 });
const fed = (share: number) => (hero: Actor) => {
  hero.needs = {
    satiety: Math.round(content.needs!.satiety.maximum * share),
    rest: content.needs!.rest.maximum,
  };
};

it("eats the most filling food that does not go to waste", () => {
  const all = [one("item.crumb"), one("item.feast"), one("item.cannedFood")];
  const chosen = (share: number, items = all) => {
    const { hero } = setup(items, fed(share));
    const choice = foodToEat(content, hero());
    return "item" in choice ? choice.item.templateId : choice.reason;
  };
  expect(chosen(0.2)).toBe("item.feast");
  expect(chosen(0.7)).toBe("item.cannedFood");
  expect(chosen(0.9)).toBe("item.crumb");
  expect(chosen(1)).toBe("command.notHungry");
  // Too much food is eaten only when there is hunger and nothing smaller.
  expect(chosen(0.6, [one("item.feast")])).toBe("item.feast");
  expect(chosen(0.95, [one("item.feast")])).toBe("command.notHungry");
  expect(chosen(0.2, [])).toBe("command.noFood");
});

it("stops the blood, then mends the health, and spares the remedies of the healthy", () => {
  const items = [one("item.medkit"), one("item.bandage")];
  const chosen = (change: (hero: Actor) => void, carried = items) => {
    const { hero } = setup(carried, change);
    const choice = cureToUse(content, hero());
    return "item" in choice ? choice.item.templateId : choice.reason;
  };
  const hurt = (hero: Actor) => {
    hero.health = { hp: 5 };
  };
  const bleeding = (hero: Actor) => {
    hurt(hero);
    hero.bleeding = { source: 1, zone: "torso", until: 100_000, nextAt: 100 } as NonNullable<
      Actor["bleeding"]
    >;
  };
  expect(chosen(hurt)).toBe("item.medkit");
  expect(chosen(bleeding)).toBe("item.bandage");
  expect(chosen(() => {})).toBe("command.notHurt");
  expect(chosen(hurt, [])).toBe("command.noRemedy");
});

it("uses food and remedies from the map with one key", () => {
  const { stack, term, hero } = setup([one("item.cannedFood"), one("item.medkit")], (entity) => {
    fed(0.3)(entity);
    entity.health = { hp: 5 };
  });
  stack.handle({ type: "eat" });
  expect(hero().inventory!.items.map(({ templateId }) => templateId)).toEqual(["item.medkit"]);
  expect(hero().needs!.satiety).toBeGreaterThan(content.needs!.satiety.maximum * 0.4);
  stack.handle({ type: "heal" });
  expect(hero().inventory!.items).toEqual([]);
  expect(hero().health!.hp).toBeGreaterThan(15);
  stack.handle({ type: "eat" });
  expect(term.toText()).toContain("Еды нет.");
});

it("takes the lantern out of the bag before it is lit", () => {
  const { stack, game, hero, term } = setup([one("item.flashlight")]);
  stack.handle({ type: "toggleLight" });
  const [lantern] = hero().inventory!.items;
  expect(hero().equipment?.light).toBe(lantern!.id);
  expect(lantern!.lit).toBe(true);
  expect(game.state.core.time).toBeGreaterThanOrEqual(90);
  stack.handle({ type: "toggleLight" });
  expect(hero().inventory!.items[0]!.lit).toBeUndefined();
  expect(hero().equipment?.light).toBe(lantern!.id);
  const bare = setup([]);
  bare.stack.handle({ type: "toggleLight" });
  expect(bare.term.toText()).toContain("Фонаря нет.");
  expect(term.toText()).not.toContain("Фонаря нет.");
});

it("sets a thing in the bag against the one in the hands", () => {
  const { stack, term } = setup([one("item.knife"), one("item.pipe")], (hero) => {
    hero.equipment = { hand: 100 };
  });
  stack.handle({ type: "openInventory" });
  expect(term.toText()).not.toContain("Сейчас в руках");
  stack.handle({ type: "move", direction: "south" });
  const shown = term.toText();
  expect(shown).toContain("ТРУБ");
  expect(shown).toContain("Сейчас в руках: Нож");
  expect(shown).toMatch(/Урон +2к6 {2}▲ 1к10/u);
  expect(shown).toMatch(/К попаданию +-5 п. п. {2}▼ \+8 п. п./u);
  // The weight is not set against: the load is the same wherever the thing hangs.
  expect(shown).toMatch(/Вес единицы +1,6 кг\s/u);
  expect(shown).not.toMatch(/Вес единицы +1,6 кг {2}[▲▼]/u);
});
