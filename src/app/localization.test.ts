import { expect, it } from "vitest";
import type { Catalog, Noun } from "../i18n";
import { createTranslator, PLAYER } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";

const phrases = {
  ...ruMessages,
  cartridges: {
    kind: "plural",
    count: "count",
    forms: {
      one: "{count} патрон",
      few: "{count} патрона",
      many: "{count} патронов",
      other: "{count} патрона",
    },
  },
  hit: {
    kind: "playerVariant",
    actor: "actor",
    target: "target",
    playerActor: "Вы ударили {target:acc}.",
    playerTarget: "{actor:nom} {actor:gender|ударил|ударила|ударило} вас.",
    other: "{actor:nom} {actor:gender|ударил|ударила|ударило} {target:acc}.",
  },
  cases: "{noun:nom}, {noun:gen}, {noun:dat}, {noun:acc}, {noun:ins}, {noun:prep}",
} satisfies Catalog;

const bandit: Noun = {
  kind: "noun",
  gender: "masculine",
  animate: true,
  forms: {
    nom: "Бандит",
    gen: "бандита",
    dat: "бандиту",
    acc: "бандита",
    ins: "бандитом",
    prep: "бандите",
  },
};
const rat: Noun = {
  kind: "noun",
  gender: "feminine",
  animate: true,
  forms: { nom: "Крыса", gen: "крысы", dat: "крысе", acc: "крысу", ins: "крысой", prep: "крысе" },
};
const creature: Noun = {
  kind: "noun",
  gender: "neuter",
  animate: true,
  forms: {
    nom: "Существо",
    gen: "существа",
    dat: "существу",
    acc: "существо",
    ins: "существом",
    prep: "существе",
  },
};
const dummy: Noun = {
  kind: "noun",
  gender: "masculine",
  animate: false,
  forms: {
    nom: "Манекен",
    gen: "манекена",
    dat: "манекену",
    acc: "манекен",
    ins: "манекеном",
    prep: "манекене",
  },
};

const text = createTranslator("ru", phrases);

it.each([
  [1, "патрон"],
  [2, "патрона"],
  [5, "патронов"],
  [11, "патронов"],
  [21, "патрон"],
  [22, "патрона"],
  [25, "патронов"],
])("selects the Russian plural for %s", (count, noun) => {
  expect(text.t("cartridges", { count })).toBe(`${count} ${noun}`);
});

it("uses six grammatical cases and selects the gendered verb form", () => {
  expect(text.t("cases", { noun: rat })).toBe("Крыса, крысы, крысе, крысу, крысой, крысе");
  expect(text.t("hit", { actor: bandit, target: rat })).toBe("Бандит ударил крысу.");
  expect(text.t("hit", { actor: rat, target: bandit })).toBe("Крыса ударила бандита.");
  expect(text.t("hit", { actor: creature, target: dummy })).toBe("Существо ударило манекен.");
});

it("selects different phrases when the hero is the actor or target", () => {
  expect(text.t("hit", { actor: PLAYER, target: rat })).toBe("Вы ударили крысу.");
  expect(text.t("hit", { actor: rat, target: PLAYER })).toBe("Крыса ударила вас.");
});

it("shows missing keys and resolves nested label references", () => {
  expect(text.t("missing.key")).toBe("missing.key");
  expect(text.has("missing.key")).toBe(false);
  expect(text.t("constructor")).toBe("constructor");
  expect(text.t("ui.world.hover", { name: "tile.wall.name" })).toBe("Под курсором: Стена");
  expect(text.t("ui.world.hover", { name: "tile.unknown.name" })).toBe(
    "Под курсором: tile.unknown.name",
  );
});

it("formats actual combat messages with names, verbs, cases and gender", () => {
  const gameText = createTranslator("ru", ruMessages, ruLexicon);
  const rat = { kind: "nounKey", key: "creature.rat.name" } as const;
  const cat = { kind: "nounKey", key: "creature.cat.name" } as const;
  const mutant = { kind: "nounKey", key: "creature.mutant.name" } as const;
  expect(
    gameText.t("log.damageTaken", { actor: PLAYER, target: rat, verb: "verb.hit", amount: 3 }),
  ).toBe("Вы ударили крысу (3).");
  expect(
    gameText.t("log.damageTaken", { actor: rat, target: PLAYER, verb: "verb.bite", amount: 1 }),
  ).toBe("Крыса укусила вас (1).");
  expect(
    gameText.t("log.damageTaken", { actor: cat, target: mutant, verb: "verb.scratch", amount: 2 }),
  ).toBe("Дикая кошка поцарапала мутанта (2).");
  expect(gameText.t("log.attackMissed", { actor: mutant, target: PLAYER })).toBe(
    "Мутант промахнулся.",
  );
  expect(gameText.t("log.actorDied", { actor: cat })).toBe("Дикая кошка погибла.");
});

it("applies catalog tones to inflected parameters without changing the plain message", () => {
  const gameText = createTranslator("ru", ruMessages, ruLexicon);
  const params = { actor: rat, target: PLAYER, verb: "verb.bite", amount: 3 };
  const parts = gameText.parts("log.damageTaken", params);
  expect(parts.filter(({ tone }) => tone)).toEqual([
    { tone: "hostile", text: "Крыса" },
    { tone: "danger", text: "3" },
  ]);
  expect(parts.map(({ text: part }) => part).join("")).toBe("Крыса укусила вас (3).");
  const item = { kind: "nounKey", key: "item.jacket.name" } as const;
  expect(gameText.parts("log.itemPickedUp", { actor: PLAYER, item, count: 1 })).toContainEqual({
    tone: "item",
    text: "куртку",
  });
});
