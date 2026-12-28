import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { terminalFlags, terminals } from "../content/terminals";
import { basementLocation, depotWorld } from "../content/world";
import { recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { cellIndex } from "../sim/core/grid";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { doorAt } from "../sim/rules/terrain";
import { decodeSave, encodeSave } from "../sim/save/codec";
import openSession from "../sim/save/examples/v12.json?raw";
import { validateMapScripts } from "../sim/script/validate";
import type { ContentRegistry } from "../sim/templates";
import { terminalFlag } from "../sim/terminal/terminal";
import type { TerminalAction } from "../sim/terminal/types";
import { validateTerminals } from "../sim/terminal/validate";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const hero = { actor: 1 } as const;
const text = createTranslator("ru", ruMessages, ruLexicon);
const gate = { x: 14, y: 5 };
const factory = (seed: string) => createDepotGame(seed, { allowDevCommands: true });

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function visit(game: Game, site: "lab" | "settlement") {
  const lab = site === "lab";
  run(game, {
    ...hero,
    type: "dev.goto",
    location: lab ? basementLocation.id : "location.settlement",
  });
  run(game, { ...hero, type: "dev.teleport", to: lab ? { x: 4, y: 6 } : { x: 13, y: 18 } });
  const target = lab ? { x: 4, y: 7 } : { x: 13, y: 17 };
  run(game, { ...hero, type: "interact", target });
}

function mount(game: Game) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text));
  return { term, stack };
}

it("freezes world turns, checks confirmation and opens the tagged lab gate only once", () => {
  const game = factory("terminal-actions");
  visit(game, "lab");
  const at = game.state.core.time;
  const before = game.snapshot();
  expect(game.execute({ ...hero, type: "wait" })).toMatchObject({
    ok: false,
    reason: "command.interactionActive",
  });
  expect(game.execute({ ...hero, type: "terminalAction", action: "gate" })).toMatchObject({
    ok: false,
    reason: "command.terminalConfirmation",
  });
  expect(
    game.execute({ ...hero, type: "terminalAction", action: "security", confirmed: true }),
  ).toMatchObject({
    ok: false,
    reason: "command.terminalUnavailable",
    messageKey: "terminal.programRequired",
  });
  expect(game.snapshot()).toEqual(before);
  expect(doorAt(game.state.location, gate)).toMatchObject({ open: false, locked: true });
  expect(
    run(game, { ...hero, type: "terminalAction", action: "gate", confirmed: true }),
  ).toContainEqual(
    expect.objectContaining({
      type: "terminalActionCompleted",
      resultKey: "terminal.lab.gate.result",
    }),
  );
  expect(doorAt(game.state.location, gate)).toMatchObject({ open: true });
  expect(game.state.core.time).toBe(at);
  expect(
    game.execute({ ...hero, type: "terminalAction", action: "gate", confirmed: true }),
  ).toMatchObject({
    ok: false,
    reason: "command.terminalDone",
  });
  run(game, { ...hero, type: "endInteraction" });
  expect(game.state.core.interaction).toBeUndefined();
  expect(game.state.core.time).toBeGreaterThan(at);
});

it("downloads a program that reveals restricted mail and adds a single technician quest entry", () => {
  const recording = recordGame(factory("terminal-replay"));
  const game = recording.game;
  run(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  run(game, {
    ...hero,
    type: "dev.quest",
    effect: { type: "startQuest", quest: "quest.technician" },
  });
  visit(game, "lab");
  expect(game.execute({ ...hero, type: "terminalReadMail", mail: "audit" })).toMatchObject({
    ok: false,
    reason: "command.terminalUnavailable",
  });
  expect(mount(game).term.toText()).not.toContain("Пропуск техника");
  run(game, { ...hero, type: "endInteraction" });
  visit(game, "settlement");
  run(game, { ...hero, type: "terminalAction", action: "download" });
  expect(game.state.core.flags?.[terminalFlags.program]).toBe(true);
  run(game, { ...hero, type: "endInteraction" });
  visit(game, "lab");
  expect(mount(game).term.toText()).toContain("Пропуск техника");
  run(game, { ...hero, type: "terminalReadMail", mail: "audit" });
  expect(run(game, { ...hero, type: "terminalReadMail", mail: "audit" })).toEqual([]);
  expect(
    game.state.core.quests?.["quest.technician"]?.entries.filter(
      ({ textKey }) => textKey === "quest.technician.audit",
    ),
  ).toHaveLength(1);
  run(game, { ...hero, type: "terminalAction", action: "security", confirmed: true });
  run(game, { ...hero, type: "endInteraction" });
  const events = run(game, { ...hero, type: "dev.teleport", to: { x: 17, y: 5 } });
  expect(events).not.toContainEqual(
    expect.objectContaining({ type: "triggered", trigger: "basement.ambush" }),
  );
  expect(game.state.core.flags?.[terminalFlags.securityOffline]).toBe(true);
  const replay = recording.replay();
  expect(replayScenario(factory, replay).hash).toBe(stateHash(game.state));
});

it("shows readable mail, scrolling, action focus and confirmation with the device palette", () => {
  const game = factory("terminal-ui");
  visit(game, "lab");
  const { term, stack } = mount(game);
  const preview = "Смена с поста снята раньше срока";
  const bodyTone = () => {
    const rows = term.toText().split("\n");
    const y = rows.findIndex((row) => row.includes(preview));
    return term.cellAt(rows[y]?.indexOf(preview) ?? -1, y)?.fg;
  };
  expect(bodyTone()).toBe("tech");
  expect(stack.showsCrt).toBe(true);
  expect(term.toText()).toContain("19 июля 2148 · 23:48");
  expect(term.toText()).toContain("ОТ:");
  expect(term.toText()).toContain("ТЕМА:");
  expect(game.state.core.flags?.[terminalFlag("terminal.lab", "mail", "shift")]).toBeUndefined();
  expect(term.toText()).toMatchSnapshot("unread inbox");
  expect(term.toColorMap()).toMatchSnapshot("mail focus colors");
  stack.handle({ type: "confirm" });
  expect(bodyTone()).toBe("tech");
  expect(term.toText()).toContain("ЧТЕНИЕ");
  expect(game.state.core.flags?.[terminalFlag("terminal.lab", "mail", "shift")]).toBe(true);
  stack.handle({ type: "move", direction: "south" });
  expect(bodyTone()).toBeUndefined();
  stack.handle({ type: "move", direction: "north" });
  expect(bodyTone()).toBe("tech");
  stack.handle({ type: "scrollText", delta: 1 });
  expect(term.toText()).toContain("до упора");
  expect(term.toText()).toMatchSnapshot("scrolled mail");
  stack.handle({ type: "switchPanel" });
  stack.handle({ type: "switchPanel" });
  expect(term.toColorMap()).toMatchSnapshot("action focus colors");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Enter — да · Esc — отмена");
  stack.handle({ type: "cancel" });
  expect(doorAt(game.state.location, gate)?.open).toBe(false);
  stack.handle({ type: "confirm" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Гермодверь открыта.");
  expect(term.toText()).toMatchSnapshot("completed action");
  stack.handle({ type: "cancel" });
  expect(game.state.core.interaction).toBeUndefined();
  // The world keeps Tab too: over the map of the region it goes to the list of places.
  expect(stack.wantsTab).toBe(true);
  expect(stack.showsCrt).toBe(false);
});

it("opens the terminal on bump, sorts mail newest first and switches the ambient floor lighting", () => {
  const game = factory("terminal-power");
  run(game, { ...hero, type: "dev.goto", location: basementLocation.id });
  run(game, { ...hero, type: "dev.teleport", to: { x: 4, y: 6 } });
  run(game, { ...hero, type: "dev.setFlag", key: terminalFlags.program, value: true });
  const { term, stack } = mount(game);
  stack.handle({ type: "move", direction: "south" });
  expect(game.state.core.interaction).toMatchObject({ kind: "terminal" });
  expect(game.state.location.entities[1]?.position).toEqual({ x: 4, y: 6 });
  const screen = term.toText().split("\n");
  expect(screen.findIndex((line) => line.includes("* Пропуск техника"))).toBeLessThan(
    screen.findIndex((line) => line.includes("* Передача смены")),
  );
  expect(term.toText()).toContain("20 июля 2148 · 03:05");
  const point = { x: 1, y: 2 };
  expect(game.lightLevel(point)).toBe(100);
  run(game, { ...hero, type: "terminalAction", action: "lights" });
  expect(game.state.location.lighting).toBe("dark");
  expect(game.lightLevel(point)).toBe(0);
  const snapshot = upgradeDepotSave(game.snapshot());
  expect(loadGame(snapshot, depotContent).state.location.lighting).toBe("dark");
  run(game, { ...hero, type: "terminalAction", action: "lights" });
  expect(game.lightLevel(point)).toBe(100);
});

it("opens an access-denied screen and rejects actions and mail without the required access", () => {
  const game = factory("terminal-denied");
  run(game, { ...hero, type: "dev.setStat", attribute: "intelligence", value: 3 });
  visit(game, "lab");
  const { term, stack } = mount(game);
  expect(term.toText()).toMatchSnapshot("access refused");
  expect(term.toColorMap()).toMatchSnapshot("access refused colors");
  expect(game.execute({ ...hero, type: "terminalReadMail", mail: "shift" })).toMatchObject({
    ok: false,
    reason: "command.terminalDenied",
  });
  expect(
    game.execute({ ...hero, type: "terminalAction", action: "gate", confirmed: true }),
  ).toMatchObject({
    ok: false,
    reason: "command.terminalDenied",
  });
  stack.handle({ type: "confirm" });
  expect(doorAt(game.state.location, gate)?.open).toBe(false);
  stack.handle({ type: "cancel" });
  expect(game.state.core.interaction).toBeUndefined();
});

it("round-trips the open session and restores its screen, past reads and completed actions", () => {
  const saved = decodeSave(openSession, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { name, snapshot } = saved.value;
  const game = loadGame(snapshot, depotContent);
  const { term, stack } = mount(game);
  expect(stack.wantsTab).toBe(true);
  expect(term.toText()).toContain("УЗЕЛ БЕЗОПАСНОСТИ");
  expect(term.toText()).not.toContain("готово");
  expect(term.toText()).not.toContain("* 19.07  дежурный");
  expect(decodeSave(encodeSave(name, game.snapshot()), depotContent)).toEqual(saved);
});

it("rejects templates with a missing result, an unknown item, or a gate tag absent from the map", () => {
  validateTerminals(depotContent, text.has);
  const lab = terminals["terminal.lab"];
  function contentWithAction(action: TerminalAction) {
    return {
      ...depotContent,
      terminals: { ...terminals, "terminal.lab": { ...lab, actions: [action] } },
    };
  }
  expect(() => validateTerminals(contentWithAction({ ...lab.actions[0], resultKey: "" }))).toThrow(
    /action result/,
  );
  const missingItem: ContentRegistry = {
    ...depotContent,
    terminals: {
      ...terminals,
      "terminal.lab": {
        ...lab,
        actions: [{ ...lab.actions[0], do: [{ type: "giveItem", item: "item.missing" }] }],
      },
    },
  };
  expect(() => validateTerminals(missingItem)).toThrow(/item/);
  const source = depotWorld.find(({ id }) => id === basementLocation.id)?.source;
  if (source?.kind !== "map") {
    throw new Error("Missing basement blueprint.");
  }
  expect(() => validateMapScripts(depotContent, { ...source.map, doors: [] }, text.has)).toThrow(
    /door/,
  );
});

it("opens a known terminal by its dev identifier across the current location", () => {
  const game = factory("terminal-dev");
  run(game, { ...hero, type: "dev.goto", location: "location.settlement" });
  run(game, { ...hero, type: "dev.terminal", terminal: "terminal.settlement" });
  expect(game.state.core.interaction).toMatchObject({
    kind: "terminal",
    terminalId: "terminal.settlement",
  });
  expect(decodeSave(encodeSave("remote", game.snapshot()), depotContent).ok).toBe(true);
});

it("renders the console on the map and reports a gate that was already destroyed", () => {
  const game = factory("terminal-destroyed-gate");
  run(game, { ...hero, type: "dev.goto", location: basementLocation.id });
  run(game, { ...hero, type: "dev.teleport", to: { x: 4, y: 6 } });
  const { term } = mount(game);
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("¤"));
  const col = term.toText().split("\n")[row]!.indexOf("¤");
  expect(term.cellAt(col, row)).toMatchObject({ fg: "terminalLight", bg: "techBg" });
  run(game, { ...hero, type: "interact", target: { x: 4, y: 7 } });
  const snapshot = game.snapshot();
  const map = snapshot.locations.find(({ id }) => id === basementLocation.id)!;
  const index = cellIndex(gate, map.width);
  delete map.doors?.[index];
  map.tiles[index] = 5;
  const brokenGate = loadGame(snapshot, depotContent);
  expect(
    brokenGate.execute({ ...hero, type: "terminalAction", action: "gate", confirmed: true }),
  ).toMatchObject({ ok: false, messageKey: "ui.terminal.missingDoor" });
  expect(
    brokenGate.state.core.flags?.[terminalFlag("terminal.lab", "action", "gate")],
  ).toBeUndefined();
});

it("upgrades an older explored basement without replacing the map or duplicating the terminal", () => {
  const game = factory("terminal-upgrade");
  run(game, { ...hero, type: "dev.goto", location: basementLocation.id });
  const old = game.snapshot();
  const location = old.locations.find(({ id }) => id === basementLocation.id)!;
  for (const { id, terminal } of Object.values(location.entities)) {
    if (terminal) {
      delete location.entities[id];
    }
  }
  const entry = old.core.world!.locations[basementLocation.id]!;
  if (entry.source.kind !== "map") {
    throw new Error("Missing basement map.");
  }
  const revertTrigger = (trigger: NonNullable<typeof location.triggers>[number]) =>
    trigger.id === "basement.ambush" ? { ...trigger, if: undefined } : trigger;
  old.core.world!.locations[basementLocation.id] = {
    ...entry,
    source: {
      kind: "map",
      map: {
        ...entry.source.map,
        terminals: undefined,
        triggers: entry.source.map.triggers?.map(revertTrigger),
      },
    },
  };
  const snapshot = {
    ...old,
    locations: old.locations.map((map) =>
      map === location ? { ...map, triggers: map.triggers?.map(revertTrigger) } : map,
    ),
  };
  const upgraded = upgradeDepotSave(snapshot);
  const active = upgraded.locations.find(({ id }) => id === basementLocation.id)!;
  expect(active.tiles).toEqual(location.tiles);
  expect(
    Object.values(active.entities).filter(({ terminal }) => terminal === "terminal.lab"),
  ).toHaveLength(1);
  expect(active.triggers?.find(({ id }) => id === "basement.ambush")?.if).toBeDefined();
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
});

it("keeps mouse hover separate from the open email and links the keyboard lists", () => {
  const game = factory("mail-hover");
  visit(game, "lab");
  const { term, stack } = mount(game);
  const rows = term.toText().split("\n");
  const first = rows.findIndex((row) => row.includes("* Передача смены"));
  const second = rows.findIndex((row, index) => index > first && row.includes("* "));
  const cell = { x: rows[second]!.indexOf("*") + 2, y: second };
  const initial = "Смена с поста снята раньше срока";
  expect(term.toText()).toContain(initial);
  stack.handle({ type: "pointer", kind: "move", cell });
  expect(term.cellAt(cell.x, cell.y)?.bg).toBe("tech");
  expect(term.toText()).toContain(initial);
  expect(game.state.core.flags?.[terminalFlag("terminal.lab", "mail", "shift")]).toBeUndefined();
  stack.handle({ type: "pointer", kind: "leave" });
  expect(term.cellAt(cell.x, cell.y)?.bg).toBe("techBg");
  stack.handle({ type: "pointer", kind: "click", cell });
  expect(term.toText()).not.toContain(initial);
  stack.handle({ type: "move", direction: "south" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Enter — да");
  stack.handle({ type: "cancel" });
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("ЧТЕНИЕ");
});

it("clips only the sender in the inbox, wraps topics and highlights all rows of the hovered letter", () => {
  const start = asciiStart(["@."], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
  });
  start.location.entities[2] = { id: 2, position: { x: 1, y: 0 }, terminal: "terminal.fixture" };
  const mailText = createTranslator("ru", {
    ...ruMessages,
    "fixture.sender": "Дежурный оператор северной станции",
    "fixture.subject": "Проверка аварийного оборудования на северном посту",
    "fixture.body": "Письмо с северного поста",
    "fixture.short": "Запись",
  });
  const content = {
    ...depotContent,
    terminals: {
      "terminal.fixture": {
        nameKey: "fixture.short",
        mail: Array.from({ length: 8 }, (_, index) => ({
          id: `letter-${index}`,
          date: { day: 20 - index, month: 1, year: 2148, hour: 9, minute: 30 },
          subjectKey: index === 0 ? "fixture.subject" : "fixture.short",
          senderKey: "fixture.sender",
          textKey: "fixture.body",
        })),
        actions: [],
      },
    },
  } satisfies ContentRegistry;
  const game = createGame({ content, start, seed: "mail-layout" });
  run(game, { type: "interact", actor: 1, target: 2 });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, mailText));
  const list = () =>
    term
      .toText()
      .split("\n")
      .map((row) => row.slice(1, 34));
  expect(list()[3]).toMatch(/^ 20\.01  Дежурный оператор .*… $/u);
  expect(list()[4]).toContain("Проверка аварийного");
  expect(list()[5]).toContain("на северном посту");
  expect(term.cellAt(1, 3)?.bg).toBe("tech");
  expect(term.cellAt(33, 5)?.bg).toBe("tech");
  expect(term.cellAt(2, 6)?.bg).toBe("techBg");
  expect(term.cellAt(2, 7)?.fg).toBe("techDim");
  stack.handle({ type: "pointer", kind: "move", cell: { x: 1, y: 8 } });
  expect(term.cellAt(2, 7)).toMatchObject({ fg: "techBg", bg: "tech" });
  expect(term.cellAt(33, 8)?.bg).toBe("tech");
  stack.handle({ type: "pointer", kind: "move", cell: { x: 16, y: 9 } });
  expect(term.cellAt(2, 7)?.bg).toBe("tech");
  expect(term.cellAt(2, 3)?.bg).toBe("techBg");
  stack.handle({ type: "pointer", kind: "move", cell: { x: 50, y: 9 } });
  expect(term.cellAt(2, 3)?.bg).toBe("tech");
  stack.handle({ type: "pointer", kind: "move", cell: { x: 15, y: 8 } });
  expect(term.toText()).toContain("Проверка аварийного оборудования");
  stack.handle({ type: "pointer", kind: "wheel", cell: { x: 5, y: 8 }, delta: 1 });
  expect(list().join("\n")).not.toContain("20.01");
  for (let index = 0; index < 7; index += 1) {
    stack.handle({ type: "move", direction: "south" });
  }
  expect(list().join("\n")).toContain("13.01");
  expect(game.state.core.flags?.[terminalFlag("terminal.fixture", "mail", "letter-7")]).toBe(true);
});

it.each(["item.pistol", "item.rocketLauncher"] as const)(
  "breaks a console with %s and saves the changed map",
  (weapon) => {
    const content = {
      ...depotContent,
      terminals: { "terminal.fixture": { ...terminals["terminal.lab"], mail: [], actions: [] } },
    };
    const build = (seed: string) => {
      const start = asciiStart(["@..........."], {
        "@": { tile: 0, player: true, creature: "creature.courier" },
        ".": { tile: 0 },
      });
      start.location.entities[2] = {
        id: 2,
        position: { x: 5, y: 0 },
        terminal: "terminal.fixture",
      };
      const player = start.location.entities[1]!;
      player.inventory = {
        items: [{ id: 20, count: 1, templateId: weapon, loaded: weapon === "item.pistol" ? 6 : 1 }],
      };
      player.equipment = { hand: 20 };
      return createGame({ start, content, seed });
    };
    const recording = recordGame(build("terminal-damage"));
    const game = recording.game;
    const shot = { ...hero, type: "fire", target: { x: 5, y: 0 } } as const;
    const events = [...run(game, shot)];
    if (weapon === "item.pistol") {
      const damaged = game.state.location.entities[2]?.health?.hp;
      expect(damaged).toBeGreaterThan(0);
      expect(damaged).toBeLessThan(terminals["terminal.lab"].durability);
      expect(decodeSave(encodeSave("damaged", game.snapshot()), content)).toMatchObject({
        ok: true,
        value: { snapshot: { locations: [{ entities: { 2: { health: { hp: damaged } } } }] } },
      });
      while (game.state.location.entities[2]) {
        events.push(...run(game, shot));
      }
    }
    expect(events).toContainEqual(
      expect.objectContaining({ type: "terminalDestroyed", position: shot.target }),
    );
    expect(game.state.location.entities[2]).toBeUndefined();
    expect(decodeSave(encodeSave("broken", game.snapshot()), content).ok).toBe(true);
    expect(replayScenario(build, recording.replay()).hash).toBe(stateHash(game.state));
  },
);
