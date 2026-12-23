import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { basementLocation, depotWorld } from "../content/world";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { neighbors } from "../sim/core/grid";
import type { TemplateId } from "../sim/core/ids";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import type { QuestEffect } from "../sim/quests/types";
import { validateQuests } from "../sim/quests/validate";
import { ammoAvailable } from "../sim/rules/items";
import { doorAt, tileAt } from "../sim/rules/terrain";
import { decodeSave, encodeSave } from "../sim/save/codec";
import v8 from "../sim/save/examples/v8.json?raw";
import { replayScenario } from "../sim/testing/replay";
import { formatGameDate } from "../ui/game-time";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createWorldScreen } from "../ui/screens/world-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import { upgradeDepotSave } from "./upgrade-depot-save";
import { createDepotGame } from "./new-game";

const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);
const factory = (seed = "quests") => createDepotGame(seed, { allowDevCommands: true });
const delivery = "quest.delivery";
const technician = "quest.technician";
const hero = (game: Game) => game.state.location.entities[actor]!;
const read = (quest: typeof delivery | typeof technician) =>
  ({ type: "readQuest", actor, quest }) as const;
const labDoor = { x: 7, y: 5 };

function scenario(game: Game) {
  const commands: Command[] = [];
  function apply(command: Command) {
    const result = game.execute(command);
    if (!result.ok) {
      throw new Error(`${JSON.stringify(command)}: ${result.reason}`);
    }
    commands.push(command);
    return result.events;
  }
  function find(templateId: TemplateId) {
    const entity = Object.values(game.state.location.entities).find(
      (entity) => entity.templateId === templateId && entity.position,
    );
    if (!entity?.position) {
      throw new Error(`No ${templateId} in this location.`);
    }
    return { ...entity, position: entity.position };
  }
  const goto = (location: string) => apply({ type: "dev.goto", actor, location });
  const choose = (node: string, choice: string) =>
    apply({ type: "dialogChoose", actor, node, choice });
  const leave = () => apply({ type: "endInteraction", actor });
  function approach(target: TemplateId) {
    const npc = find(target);
    const to = neighbors(game.state.location, npc.position).find(
      (point) =>
        tileAt(depotContent, game.state.location, point)?.passable &&
        (game.actorAt(point) === undefined || game.actorAt(point) === actor),
    );
    if (!to) {
      throw new Error(`Cannot reach ${target}.`);
    }
    apply({ type: "dev.teleport", actor, to });
    return npc.id;
  }
  const talk = (target: TemplateId) => apply({ type: "talk", actor, target: approach(target) });
  function wakeSettlers() {
    apply({ type: "dev.setTime", actor, minute: 8 * 60 });
  }
  function acceptDelivery() {
    talk("creature.settler");
    choose("hello", "directions");
    choose("directions", "parcel");
    leave();
  }
  function acceptSearch() {
    talk("creature.medic");
    choose("hello", "search");
    choose("search", "accept");
  }
  function completeDelivery() {
    goto("location.wastes");
    talk("creature.contact");
    choose("hello", "deliver");
    leave();
  }
  return {
    apply,
    commands,
    find,
    approach,
    goto,
    choose,
    leave,
    talk,
    acceptDelivery,
    acceptSearch,
    wakeSettlers,
    completeDelivery,
  };
}

it("completes a delivery across maps and reproduces its events and read state in replay", () => {
  const recording = recordGame(factory("parcel-replay"));
  const game = recording.game;
  const run = scenario(game);
  run.goto("location.settlement");
  run.wakeSettlers();
  const startedAt = game.state.core.time;
  run.acceptDelivery();
  expect(game.state.core.quests?.[delivery]).toMatchObject({
    startedAt,
    status: "active",
    stage: "parcel",
    read: 0,
  });
  expect(ammoAvailable(hero(game), "item.parcel")).toBe(1);
  run.completeDelivery();
  expect(game.state.core.quests?.[delivery]).toMatchObject({ status: "done", stage: "road" });
  expect(game.state.core.quests?.[delivery]?.entries.map(({ textKey }) => textKey)).toEqual([
    "quest.delivery.parcel",
    "quest.delivery.road",
    "quest.delivery.done",
  ]);
  expect(game.state.core.log).toContainEqual(expect.objectContaining({ key: "log.questUpdated" }));
  expect(ammoAvailable(hero(game), "item.parcel")).toBe(0);
  expect(ammoAvailable(hero(game), "item.token")).toBe(18);
  expect(hero(game).progression?.xp).toBeGreaterThan(40);
  const now = game.state.core.time;
  run.apply(read(delivery));
  expect(game.state.core.time).toBe(now);
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay?.commands).toEqual(run.commands);
  expect(replayScenario(factory, replay!).state).toEqual(game.state);
});

it.each(["medicine", "clear"] as const)(
  "finds the technician through the %s branch and reports to the medic",
  (choice) => {
    const game = factory(`search-${choice}`);
    const run = scenario(game);
    run.goto("location.settlement");
    run.apply({ type: "dev.setInvulnerable", actor, enabled: true });
    run.acceptSearch();
    run.goto(basementLocation.id);
    expect(game.state.core.quests?.[technician]?.stage).toBe("inside");
    const guard = run.approach("creature.labGuard");
    run.apply({ type: "dev.setHealth", actor, target: guard, hp: 1 });
    for (let tries = 0; tries < 10 && game.state.location.entities[guard]; tries += 1) {
      run.apply({ type: "attack", actor, target: guard });
    }
    expect(game.state.location.entities[guard]).toBeUndefined();
    expect(game.state.core.quests?.[technician]?.stage).toBe("clear");
    const key = Object.values(game.state.location.entities).find(
      ({ item }) => item?.templateId === "item.labKey",
    )!;
    run.apply({ type: "dev.teleport", actor, to: key.position! });
    run.apply({ type: "pickUp", actor, item: key.id });
    expect(game.state.core.quests?.[technician]?.entries.at(-1)?.textKey).toBe(
      "quest.technician.key",
    );
    const notes = game.state.core.quests?.[technician]?.entries.length;
    const keyId = hero(game).inventory!.items.find(
      ({ templateId }) => templateId === "item.labKey",
    )!.id;
    run.apply({ type: "drop", actor, item: keyId });
    run.apply({ type: "pickUp", actor, item: keyId });
    expect(game.state.core.quests?.[technician]?.entries.length).toBe(notes);
    run.apply({ type: "dev.teleport", actor, to: { x: 6, y: 5 } });
    run.apply({ type: "interact", actor, target: labDoor });
    expect(doorAt(game.state.location, labDoor)?.open).toBe(true);
    if (choice === "medicine") {
      run.apply({ type: "dev.give", actor, templateId: "item.medkit", count: 1 });
    }
    run.talk("creature.technician");
    run.choose("hello", choice);
    expect(game.state.core.quests?.[technician]?.stage).toBe(
      choice === "medicine" ? "treated" : "warned",
    );
    expect(ammoAvailable(hero(game), "item.medkit")).toBe(0);
    run.leave();
    run.goto("location.settlement");
    run.talk("creature.medic");
    run.choose("hello", "search");
    run.choose("search", "report");
    expect(game.state.core.quests?.[technician]?.status).toBe("done");
    const finished = structuredClone(game.state.core.quests?.[technician]);
    run.goto(basementLocation.id);
    run.apply({ type: "dev.setHealth", actor, target: run.find("creature.technician").id, hp: 0 });
    expect(game.state.core.quests?.[technician]).toEqual(finished);
  },
);

it("keeps a failed quest closed after later world events and restores notes and read markers", () => {
  const game = factory("failed-quest");
  const run = scenario(game);
  run.goto("location.settlement");
  run.wakeSettlers();
  run.acceptDelivery();
  run.acceptSearch();
  run.completeDelivery();
  run.goto(basementLocation.id);
  run.apply({ type: "dev.setHealth", actor, target: run.find("creature.technician").id, hp: 0 });
  expect(game.state.core.quests?.[technician]?.status).toBe("failed");
  const failed = structuredClone(game.state.core.quests?.[technician]);
  run.apply({ type: "dev.setHealth", actor, target: run.find("creature.labGuard").id, hp: 0 });
  expect(game.state.core.quests?.[technician]).toEqual(failed);
  run.apply(read(delivery));
  const saved = decodeSave(encodeSave("quest save", game.snapshot()), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const restored = loadGame(saved.value.snapshot, depotContent);
  expect(restored.snapshot()).toEqual(game.snapshot());
  expect(restored.state.core.quests?.[delivery]?.read).toBe(3);
  expect(restored.state.core.quests?.[technician]?.read).toBe(0);
});

it("starts a quest once, rejects unknown stages and validates that content can finish", () => {
  const game = factory();
  const run = scenario(game);
  const command = {
    type: "dev.quest",
    actor,
    effect: { type: "startQuest", quest: delivery },
  } as const;
  const first = run.apply(command);
  expect(first).toContainEqual(expect.objectContaining({ type: "questEntryAdded" }));
  expect(run.apply(command)).toEqual([]);
  expect(game.state.core.quests?.[delivery]?.entries).toHaveLength(1);
  expect(
    game.execute({
      type: "dev.quest",
      actor,
      effect: { type: "setQuestStage", quest: delivery, stage: "missing" },
    }),
  ).toMatchObject({ ok: false, reason: "command.noQuest" });
  const choices = {
    ...depotContent.quests,
    [delivery]: { ...depotContent.quests[delivery], triggers: [] },
  };
  expect(() =>
    validateQuests({ ...depotContent, quests: choices, dialogs: {} }, depotWorld, (key) =>
      text.has(key),
    ),
  ).toThrow(/no reachable completion/u);
  expect(() => validateQuests(depotContent, depotWorld, (key) => text.has(key))).not.toThrow();
  expect(formatGameDate(86400 * TICKS_PER_SECOND, depotContent.calendar)).toEqual({
    day: 21,
    month: 7,
    year: 2148,
    time: "03:28",
  });
});

it("renders the empty journal, active quests ordered by start time and the archived quests", () => {
  const game = factory();
  const run = scenario(game);
  const term = new MemoryTerminal(76, 19);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openJournal" });
  expect(term.toText()).toMatchSnapshot("empty");
  stack.handle({ type: "cancel" });

  run.goto("location.settlement");
  run.wakeSettlers();
  run.acceptDelivery();
  run.acceptSearch();
  stack.handle({ type: "openJournal" });
  expect(term.toText()).toMatchSnapshot("active");
  expect(term.toText()).toContain("Проводник · Перевал");
  // A line of the contents says nothing about the words: a quest is read when it is open.
  expect(game.state.core.quests?.[delivery]?.read).toBe(0);
  stack.handle({ type: "confirm" });
  expect(term.toText()).toMatchSnapshot("one quest");
  expect(term.toText()).toContain("Проводник, Перевал");
  expect(game.state.core.quests?.[delivery]?.read).toBe(1);
  expect(game.state.core.quests?.[technician]?.read).toBe(0);
  stack.handle({ type: "move", direction: "south" });
  expect(game.state.core.quests?.[technician]?.read).toBe(1);
  stack.handle({ type: "cancel" });
  expect(term.toText()).not.toContain("новое!");
  stack.handle({ type: "cancel" });
  run.completeDelivery();
  run.goto(basementLocation.id);
  run.apply({ type: "dev.setHealth", actor, target: run.find("creature.technician").id, hp: 0 });
  stack.handle({ type: "openJournal" });
  expect(term.toText()).toMatchSnapshot("all");
  expect(term.toText()).toContain("Закрыто");
  const rows = term.toText().split("\n");
  for (const [name, pen] of [
    ["Пропавший техник", "bookRed"],
    ["Посылка на пустошь", "bookInk"],
  ] as const) {
    const y = rows.findIndex((line) => line.slice(0, 38).includes(name));
    const x = rows[y]!.indexOf(name);
    expect(term.cellAt(x, y)).toMatchObject({ fg: "bookInk", struck: pen });
    expect(term.cellAt(x + name.length - 1, y)?.struck).toBe(pen);
  }
});

it("keeps quest notes in one ink, with no frame, and crosses out what is over", () => {
  const game = factory();
  const apply = (effect: QuestEffect) =>
    expect(game.execute({ type: "dev.quest", actor, effect } as Command).ok).toBe(true);
  apply({ type: "startQuest", quest: delivery });
  apply({ type: "setQuestStage", quest: delivery, stage: "road" });
  apply({ type: "finishQuest", quest: delivery, status: "failed" });
  expect(game.state.core.quests?.[delivery]?.entries.map(({ mark }) => mark)).toEqual([
    "done",
    "failed",
    undefined,
  ]);
  const term = new MemoryTerminal(120, 40);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  stack.handle({ type: "openJournal" });
  stack.handle({ type: "confirm" });
  term.flush();
  const rows = term.toText().split("\n");
  const note = (words: string) => {
    const y = rows.findIndex((line) => line.includes(words));
    return { cell: term.cellAt(rows[y]!.indexOf(words), y), line: rows[y]! };
  };
  expect(note("Я взял у").cell).toMatchObject({ fg: "bookInk", struck: "bookInk" });
  expect(note("Я вышел").cell).toMatchObject({ fg: "bookInk", struck: "bookRed" });
  // A goal is written like any other note: no red frame around it.
  expect(note("Я вышел").line).not.toContain("│ Я вышел");
  expect(note("Связной погиб").cell?.fg).toBe("bookInk");
  expect(note("Связной погиб").cell?.struck).toBeUndefined();
  expect(note("Связной погиб").line).not.toContain("│ Связной");
});

it("loads a quest fixture and rejects a read cursor past the final note", () => {
  expect(decodeSave(v8, depotContent)).toMatchObject({
    ok: true,
    value: { snapshot: { core: { quests: { [delivery]: { read: 1 } } } } },
  });
  expect(decodeSave(v8.replace('"read": 1', '"read": 2'), depotContent)).toEqual({
    ok: false,
    reason: "save.invalid",
  });
});

it("adds the quest contacts to visited maps from before quests without resetting them", () => {
  const game = factory("pre-quest-save");
  const run = scenario(game);
  run.goto("location.wastes");
  run.goto(basementLocation.id);
  const snapshot = game.snapshot();
  delete snapshot.core.world!.npcs;
  delete snapshot.core.world!.offstage;
  delete snapshot.core.world!.appointments;
  for (const [id, templateId, trigger] of [
    ["location.wastes", "creature.contact", "wastes.contactLost"],
    [basementLocation.id, "creature.technician", "basement.technicianLost"],
  ] as const) {
    const map = snapshot.locations.find((location) => location.id === id)!;
    const definition = snapshot.core.world!.locations[id]!;
    if (definition.source.kind !== "map") {
      throw new Error("Expected an authored map");
    }
    const entities = Object.fromEntries(
      Object.entries(map.entities).filter(([, entry]) => entry.templateId !== templateId),
    );
    const triggers = map.triggers?.filter(({ id }) => id !== trigger);
    const index = snapshot.locations.indexOf(map);
    const replacement = { ...map, entities, triggers };
    (snapshot.locations as (typeof map)[])[index] = replacement;
    snapshot.core.world!.locations[id] = {
      ...definition,
      source: {
        kind: "map",
        map: {
          ...definition.source.map,
          triggers,
          actors: definition.source.map.actors?.filter((spawn) => spawn.templateId !== templateId),
        },
      },
    };
  }
  const upgraded = upgradeDepotSave(snapshot);
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
  const valid = decodeSave(encodeSave("upgraded", upgraded), depotContent);
  expect(valid.ok).toBe(true);
  for (const [id, templateId] of [
    ["location.wastes", "creature.contact"],
    [basementLocation.id, "creature.technician"],
  ] as const) {
    const before = snapshot.locations.find((map) => map.id === id)!;
    const after = upgraded.locations.find((map) => map.id === id)!;
    expect(after.explored).toEqual(before.explored);
    expect(after.tiles).toEqual(before.tiles);
    expect(
      Object.values(after.entities).find((entity) => entity.templateId === templateId)?.tag,
    ).toBeDefined();
  }
});

it("shows the short settlement name and a green requirement for the parcel in hand", () => {
  const game = factory();
  const run = scenario(game);
  run.goto("location.settlement");
  run.wakeSettlers();
  run.talk("creature.medic");
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  expect(term.toText()).toContain("ФЕЛЬДШЕР · Перевал");
  run.leave();
  run.acceptDelivery();
  run.goto("location.wastes");
  run.talk("creature.contact");
  const second = new ScreenStack(term, (draw) => draw());
  second.push(createWorldScreen(second, game, depotContent, text));
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("Вот твоя посылка."));
  expect(rows[y]).toContain("Посылка");
  expect(term.cellAt(rows[y]!.indexOf("Посылка"), y)?.fg).toBe("ok");
});
