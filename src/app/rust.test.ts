import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createGame, loadGame } from "../sim/game";
import { attackProfile } from "../sim/rules/combat";
import { cleanedAge, cleaningLimit, misfireChance } from "../sim/rules/rust";
import { merchantPrices } from "../sim/rules/trade";
import { decodeSave, encodeSave } from "../sim/save/codec";
import type { ItemTemplateId } from "../sim/state/items";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { ageFurniture } from "../sim/world/aging";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { MemoryTerminal } from "../ui/memory-terminal";
import { rustedPicture, rustOf } from "../ui/rusted-picture";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);

function setup(age: number, templateId: ItemTemplateId = "item.pistol", seed = "rust") {
  const start = asciiStart(["@........."], {
    "@": { tile: 0, player: true, creature: "creature.courier" },
    ".": { tile: 0 },
  });
  const hero = start.location.entities[actor]!;
  const gun = depotContent.items[templateId as "item.pistol"]?.kind === "ranged";
  hero.inventory = {
    items: [
      { id: 20, templateId, count: 1, ...(gun && { loaded: 6 }), ...(age && { age }) },
      { id: 21, templateId: "item.ammo", count: 60 },
      { id: 22, templateId: "item.cleaningKit", count: 2 },
    ],
  };
  if (
    (depotContent.items as Record<string, { kind: string } | undefined>)[templateId]?.kind !==
    "misc"
  ) {
    hero.equipment = { hand: 20 };
  }
  const game = createGame({ start, content: depotContent, seed, allowDevCommands: true });
  return { game, weapon: () => game.state.location.entities[actor]!.inventory!.items[0]! };
}
const shoot = { type: "fire", actor, target: { x: 6, y: 0 } } as const;

it("lets an old gun misfire, and a dud still costs a round and a turn", () => {
  const { game, weapon } = setup(80);
  let duds = 0;
  for (let shot = 0; shot < 40; shot += 1) {
    if (!weapon().loaded) {
      expect(game.execute({ type: "reload", actor }).ok).toBe(true);
    }
    const loaded = weapon().loaded!;
    const before = game.state.core.time;
    const result = game.execute(shoot);
    expect(result.ok && weapon().loaded).toBe(loaded - 1);
    expect(game.state.core.time).toBeGreaterThan(before);
    if (result.ok && result.events.some(({ type }) => type === "weaponMisfired")) {
      expect(result.events.some(({ type }) => type === "shotFired")).toBe(false);
      duds += 1;
    }
  }
  expect(misfireChance(80)).toBe(30);
  expect(duds).toBeGreaterThan(4);
  expect(duds).toBeLessThan(22);
  expect(misfireChance(10)).toBe(0);
});

it("does not shoot from a gun that has rusted through", () => {
  const { game, weapon } = setup(94);
  expect(game.execute(shoot)).toMatchObject({ ok: false, reason: "command.seized" });
  expect(weapon().loaded).toBe(6);
  // A kit comes too late for it as well.
  expect(game.execute({ type: "use", actor, item: 22 })).toMatchObject({
    ok: false,
    reason: "command.tooRusty",
  });
});

it("spoils the aim of a gun and the edge of a knife", () => {
  const profile = (age: number, id: ItemTemplateId) => {
    const { game } = setup(age, id);
    const template = depotContent.items[id as "item.pistol"];
    return attackProfile(
      depotContent,
      game.state.location.entities[actor]!,
      { templateId: "creature.rat" },
      template.weapon,
    );
  };
  expect(profile(0, "item.pistol").clean - profile(70, "item.pistol").clean).toBe(10);
  expect(profile(0, "item.knife").modifier - profile(70, "item.knife").modifier).toBe(2);
  expect(profile(15, "item.pistol")).toEqual(profile(0, "item.pistol"));
});

it("takes the rust off with a kit, the better the handier the hero is", () => {
  const clean = (technique: number) => {
    const { game, weapon } = setup(60);
    expect(
      game.execute({ type: "dev.setStat", actor, attribute: "technique", value: technique }).ok,
    ).toBe(true);
    const before = game.state.core.time;
    const result = game.execute({ type: "use", actor, item: 22 });
    expect(game.state.core.time - before).toBeGreaterThanOrEqual(result.ok ? 6000 : 0);
    return result.ok ? (weapon().age ?? 0) : result.reason;
  };
  expect(clean(1)).toBe("command.tooRusty");
  expect(clean(5)).toBe(cleanedAge(60, 5));
  expect(clean(10)).toBeLessThan(clean(5) as number);
  expect(cleaningLimit(5)).toBe(70);
  const fresh = setup(0);
  expect(fresh.game.execute({ type: "use", actor, item: 22 })).toMatchObject({
    ok: false,
    reason: "command.notRusty",
  });
});

it("pays less for old iron and takes a dead gun for scrap", () => {
  const { game } = setup(0);
  const merchant = {
    id: 9,
    merchant: { templateId: "merchant.settlement", restockAt: 0 },
  } as Parameters<typeof merchantPrices>[2];
  const price = (age: number) =>
    merchantPrices(depotContent, game.state.core, merchant, {
      templateId: "item.pistol",
      ...(age && { age }),
    })?.sell ?? 0;
  expect(price(40)).toBeLessThan(price(0));
  expect(price(80)).toBeLessThan(price(40));
  expect(price(95)).toBeLessThan(price(80) / 2);
  expect(price(95)).toBeGreaterThan(0);
});

it("keeps the age in a save and refuses an impossible one", () => {
  const { game } = setup(55);
  const saved = encodeSave("rust", game.snapshot());
  const result = decodeSave(saved, depotContent);
  expect(result.ok).toBe(true);
  if (result.ok) {
    const items = loadGame(result.value.snapshot, depotContent).state.location.entities[actor]!
      .inventory!.items;
    expect(items[0]!.age).toBe(55);
  }
  expect(decodeSave(saved.replace('"age":55', '"age":400'), depotContent).ok).toBe(false);
});

it("turns wooden furniture to wreckage and dust with the years, and leaves the iron", () => {
  const floor = prepareDungeonPreviews(depotContent, generatedDungeons, "lab", "alpha").floor(1)!;
  const { tiles, facility } = floor;
  const numbers = new Map(depotContent.tiles.map(({ id }, index) => [id as string, index]));
  const at = (id: string) => numbers.get(id)!;
  const count = (years: number) => {
    // Everything that could have been wooden is whole again.
    const restored = Uint16Array.from(tiles, (tile) =>
      [at("tile.metalShelf"), at("tile.shelfWreck")].includes(tile)
        ? at("tile.shelf")
        : [at("tile.metalTable"), at("tile.tableWreck"), at("tile.woodDust")].includes(tile)
          ? at("tile.facilityTable")
          : tile,
    );
    ageFurniture(depotContent, "alpha", { id: "location.lab.1", tiles: restored, facility }, years);
    const number = (...ids: string[]) =>
      restored.filter((tile) => ids.some((id) => at(id) === tile)).length;
    return {
      whole: number("tile.shelf", "tile.facilityTable"),
      wreck: number("tile.shelfWreck", "tile.tableWreck"),
      dust: number("tile.woodDust"),
      metal: number("tile.metalShelf", "tile.metalTable"),
    };
  };
  const young = count(1);
  const old = count(25);
  expect(young.metal).toBe(old.metal);
  expect(young.dust).toBe(0);
  expect(old.whole).toBeLessThan(young.whole);
  expect(old.dust + old.wreck).toBeGreaterThan(young.wreck);
});

it("draws more rust on an older thing and keeps its spots", () => {
  const picture = {
    rows: depotContent.pictures.items["item.pistol"]!,
    tones: depotContent.pictures.tones,
  };
  const rusty = (age: number) =>
    rustedPicture(picture, "20", rustOf(age))
      .rows.join("")
      .replace(/[^1-4]/gu, "").length;
  expect(rusty(0)).toBe(0);
  expect(rusty(40)).toBeGreaterThan(0);
  expect(rusty(85)).toBeGreaterThan(rusty(40) * 1.5);
  expect(rustedPicture(picture, "20", 0.5)).toEqual(rustedPicture(picture, "20", 0.5));
});

it("tells of the rust on the card in the bag", () => {
  const { game } = setup(60);
  const term = new MemoryTerminal(110, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openInventory" });
  expect(term.toText()).toContain("Ржавчина в каждом стыке.");
});

it("says in the card and in the row that a dead gun shoots no more", () => {
  const { game } = setup(95);
  const term = new MemoryTerminal(110, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openInventory" });
  const screen = term.toText();
  expect(screen).toContain("Стрелять из него уже нельзя. Только на лом.");
  expect(screen).toMatch(/Пистолет +хлам/u);
  // The cleaning kit is no medicine: it lies among other things.
  expect(screen.indexOf("ПРОЧЕЕ")).toBeGreaterThan(-1);
  expect(screen).not.toContain("ЛЕКАРСТВА");
});

it("lists grenades and mines among weapons, with their rust in the row", () => {
  const { game } = setup(60, "item.fragGrenade");
  const term = new MemoryTerminal(110, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openInventory" });
  const screen = term.toText();
  expect(screen.indexOf("ОРУЖИЕ")).toBeLessThan(screen.indexOf("ПАТРОНЫ"));
  expect(screen).toMatch(/граната +ржавая/u);
});

it("misfires and cleans the same way in a replay", () => {
  const factory = () => setup(70).game;
  const recording = recordGame(factory());
  const { game } = recording;
  for (let shot = 0; shot < 6; shot += 1) {
    expect(game.execute(shoot).ok).toBe(true);
  }
  expect(game.execute({ type: "use", actor, item: 22 }).ok).toBe(true);
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});
