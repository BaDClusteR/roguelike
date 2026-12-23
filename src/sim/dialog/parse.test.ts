import { expect, it } from "vitest";
import { parseCondition } from "./expression";
import { parseDialog } from "./parse";
import { allSteps } from "./steps";

const parse = (source: string) => parseDialog("dialog.test", source, "test/dialog.dlg");
const condition = (source: string) =>
  parseCondition(source, (message) => {
    throw new Error(message);
  });

it("reads places, conditions, replies and commands", () => {
  const { dialog, texts } = parse(`
# The first place opens the conversation.
:hello
Снова в дорогу?
if: !global.doctorGaveFreeMedkit
  give: item.medkit 2
  set: global.doctorGaveFreeMedkit
  Вот тебе две аптечки в дорогу. На всякий случай.

if: global.doctorMissionCompleted
  * missionCompleted Я выполнил твое поручение
else:
  if: !global.doctorMissionTaken
    * startMission Есть поручение для курьера?

:startMission
give: item.package
Да, есть одно. Нужно отнести вот этот сверток моему другу на Перевал.
start: doctorMission

:missionCompleted
Спасибо.
`);
  expect(dialog.start).toBe("hello");
  expect(dialog.nodes).toMatchSnapshot();
  expect(texts).toEqual({
    "dialog.test.hello.1": "Снова в дорогу?",
    "dialog.test.hello.2": "Вот тебе две аптечки в дорогу. На всякий случай.",
    "dialog.test.hello.to.missionCompleted": "Я выполнил твое поручение",
    "dialog.test.hello.to.startMission": "Есть поручение для курьера?",
    "dialog.test.startMission.1":
      "Да, есть одно. Нужно отнести вот этот сверток моему другу на Перевал.",
    "dialog.test.missionCompleted.1": "Спасибо.",
  });
});

it("gives `and` priority over `or` and understands brackets and negation", () => {
  const flag = (key: string) => ({ type: "flag", key, equals: true });
  expect(condition("global.a or global.b and !global.c")).toEqual({
    type: "any",
    of: [flag("a"), { type: "all", of: [flag("b"), { type: "not", of: flag("c") }] }],
  });
  expect(condition("not (global.a or global.b) and global.c")).toEqual({
    type: "all",
    of: [{ type: "not", of: { type: "any", of: [flag("a"), flag("b")] } }, flag("c")],
  });
});

it.each([
  ["global.town.visits == 3", { type: "flag", key: "town.visits", equals: 3 }],
  ["global.mood != angry", { type: "not", of: { type: "flag", key: "mood", equals: "angry" } }],
  ["item.medkit", { type: "hasItem", item: "item.medkit" }],
  ["item.medkit > 1", { type: "hasItem", item: "item.medkit", count: 2 }],
  ["quest.delivery == road", { type: "questStage", quest: "quest.delivery", stage: "road" }],
  ["quest.delivery == done", { type: "questStatus", quest: "quest.delivery", status: "done" }],
  ["reputation <= -10", { type: "not", of: { type: "reputation", atLeast: -9 } }],
  ["reputation.settlers >= 10", { type: "reputation", faction: "faction.settlers", atLeast: 10 }],
  ["intelligence >= 5", { type: "stat", stat: "intelligence", atLeast: 5 }],
  ["psi >= 12", { type: "psi", atLeast: 12 }],
  ["time == night", { type: "timeOfDay", period: "night" }],
] as const)("reads the check %s", (source, expected) => {
  expect(condition(source)).toEqual(expected);
});

it("takes names out of the words and tells what waits behind a reply", () => {
  const { dialog, texts } = parse(`
:hello
Держи {item.medkit:acc}, {hero}.
* shop Покажи товары.
* join Пойдём.
* bye Пока.

:shop
trade:

:join
join:
`);
  expect(texts["dialog.test.hello.1"]).toBe("Держи {p1:acc}, {p2:key}.");
  expect([...allSteps(dialog.nodes.hello!)]).toMatchObject([
    { params: { p1: { kind: "item", id: "item.medkit" }, p2: { kind: "hero" } } },
    { id: "shop", next: "shop", leads: "trade" },
    { id: "join", next: "join", leads: "away" },
    { id: "bye", leads: "away" },
  ]);
});

it.each([
  ["Привет", "1: expected a place"],
  [":hello\ngiv: item.medkit", '2: unknown command "giv:"; did you mean "give:"?'],
  [":hello\ngive item.medkit", "2: a command needs a colon: give:"],
  [":hello\ngive: item.medkit много", '2: "много" is not a suitable number'],
  [":hello\nif: global.a\nПривет", "2: the next line has to be indented"],
  [":hello\nif: globl.a\n  Привет", '2: unknown name "globl.a" in a condition'],
  [":hello\nif: global.a global.b\n  Привет", '2: unexpected "global.b"; join checks with'],
  [":hello\nif: global.a && global.b\n  Привет", "2: cannot read the condition at"],
  [":hello\nif: (global.a\n  Привет", "2: a bracket is not closed"],
  [":hello\nПривет\n\nelse:\n  Пока", '4: "else:" has no "if:" above it'],
  [":hello\nПривет\n  Пока", "3: this line is indented more"],
  [":hello\n* shop", "2: expected a place and the words"],
  [":hello\nПривет\n* shop Товары", '3: there is no place "shop"'],
  [":hello\ngoto: shop", '2: there is no place "shop"'],
  [":hello\nПривет\n:hello\nПока", '3: the place "hello" is described twice'],
  [":bye\nПока", '1: "bye" already means the end'],
  [":hello\n\tПривет", "2: indent with spaces"],
  [":hello\nВот {item}", "2: unknown name {item}"],
  [":hello\n[Кивает. Держи.", '2: "[" is not closed'],
  [":hello\nДержи.] Вот", '2: "]" without "["'],
  [":hello\n[Ищет [долго].] Вот", "2: an action in brackets is not closed"],
  [":hello\n[ ] Вот", "2: the brackets [ ] are empty"],
])("points at the line of a mistake: %j", (source, message) => {
  expect(() => parse(source)).toThrow(`test/dialog.dlg:${message}`);
});

it("writes a fact about a person into the book and refuses a half of the command", () => {
  const { dialog } = parse(`
:hello
learn: keeper boxes
Сорок.
`);
  expect([...allSteps(dialog.nodes["hello"]!)]).toContainEqual({
    type: "do",
    effect: { type: "learnFact", person: "person.keeper", fact: "boxes" },
  });
  expect(() => parse(":hello\nlearn: keeper\n")).toThrow(/person and one of their facts/u);
  expect(() => parse(":hello\nlearn: keeper boxes more\n")).toThrow(
    /person and one of their facts/u,
  );
});

it("lets a place wait with no replies at all", () => {
  const { dialog } = parse(`
:hello
Понял. Жду.
wait:
`);
  expect([...allSteps(dialog.nodes["hello"]!)]).toContainEqual({ type: "wait" });
  expect(() => parse(":hello\nwait: now\n")).toThrow(/nothing is expected/u);
});

it("hangs up the walkie from a place of the talk", () => {
  const { dialog } = parse(`
:hello
Вижу тебя.
hangup:
`);
  expect([...allSteps(dialog.nodes["hello"]!)]).toContainEqual({
    type: "do",
    effect: { type: "hangUp" },
  });
});
