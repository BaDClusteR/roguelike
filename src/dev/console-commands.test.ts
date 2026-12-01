import { expect, it, vi } from "vitest";
import { createGame } from "../sim/game";
import { createTranslator } from "../i18n";
import { asciiStart } from "../sim/testing/scenario";
import { effectContent } from "../sim/testing/effects";
import { combatContent, encounter } from "../sim/testing/encounter";
import { ConsoleError, createConsoleCommands, parseCommand } from "./console-commands";

it("parses negative integers, quoted strings and escapes", () => {
  expect(parseCommand("  tp -12 +4\t")).toEqual(["tp", "-12", "+4"]);
  expect(parseCommand('spawn "creature.rat"')).toEqual(["spawn", "creature.rat"]);
  expect(parseCommand("probe 'два слова' \"\" escaped\\ space")).toEqual([
    "probe",
    "два слова",
    "",
    "escaped space",
  ]);
  expect(() => parseCommand('spawn "rat')).toThrow("dev.error.incompleteQuote");
  expect(() => parseCommand("spawn rat\\")).toThrow("dev.error.incompleteQuote");
});

it("sets hero health and applies or clears individual conditions", async () => {
  const content = {
    ...effectContent,
    creatures: {
      ...effectContent.creatures,
      "creature.player": {
        ...effectContent.creatures["creature.player"],
        blood: { color: "blood.red" },
      },
    },
  } as const;
  const game = createGame({
    content,
    start: asciiStart(["@."]),
    seed: "debug-conditions",
    allowDevCommands: true,
  });
  const output = vi.fn();
  const commands = createConsoleCommands({
    text: createTranslator("en", {}),
    content,
    activeGame: () => game,
    actorUnderPointer: () => undefined,
    execute(current, command) {
      const result = current.execute(command);
      if (!result.ok) {
        throw new ConsoleError(result.reason);
      }
      return result.events;
    },
    output,
    clear: () => {},
    setChannel: () => {},
    replaySave: () => {},
    replayLoad: async () => true,
  });
  const hero = game.state.location.entities[1]!;
  await commands.run("hp 2");
  expect(hero.health?.hp).toBe(2);
  await commands.run("effect poison");
  await commands.run("effect bleed 300");
  expect(hero.bleeding?.until).toBe(300);
  await commands.run("uneffect poison");
  expect(hero.effects).toEqual([]);
  expect(hero.bleeding).toBeDefined();
  await commands.run("effect poison");
  await commands.run("uneffect all");
  expect(hero.effects).toEqual([]);
  expect(hero.bleeding).toBeUndefined();
  expect(output).toHaveBeenLastCalledWith("dev.result.uneffect");
});

it("handles argument errors and optional coordinates and targets without leaving the command loop", async () => {
  const content = { ...combatContent, progression: { thresholds: [0, 10, 30], pointsPerLevel: 2 } };
  const game = encounter(["@........"], { content, allowDevCommands: true });
  const output = vi.fn();
  const setChannel = vi.fn();
  const save = vi.fn();
  const load = vi.fn(async () => true);
  const commands = createConsoleCommands({
    text: createTranslator("en", {
      "dev.result.killGroup": "{count}",
      "dev.result.xp": "+{gained} ({total})",
      "dev.result.level": "{level}",
    }),
    content,
    activeGame: () => game,
    actorUnderPointer: () => game.actorAt({ x: 5, y: 0 }),
    execute(current, command) {
      const result = current.execute(command);
      if (!result.ok) {
        throw new ConsoleError(result.reason);
      }
      return result.events;
    },
    output,
    clear: () => {},
    setChannel,
    replaySave: save,
    replayLoad: load,
  });

  await commands.run("tp 2.5 0");
  expect(output).toHaveBeenLastCalledWith("dev.error.integer");
  await commands.run("spawn hunter 4");
  expect(output).toHaveBeenLastCalledWith("dev.error.usage");
  await commands.run("constructor");
  expect(output).toHaveBeenLastCalledWith("dev.error.unknown");
  await commands.run("time -2s");
  expect(output).toHaveBeenLastCalledWith("dev.error.duration");
  expect(game.state.core.time).toBe(0);

  await commands.run('spawn "creature.hunter" 5 0');
  expect(game.actorAt({ x: 5, y: 0 })).toBe(2);
  await commands.run("kill");
  expect(game.state.location.entities[2]).toBeUndefined();
  await commands.run("spawn hunter");
  expect(game.actorAt({ x: 1, y: 0 })).toBe(3);
  await commands.run("kill 3");
  await commands.run("spawn hunter 6 0");
  await commands.run("spawn neutral 7 0");
  await commands.run("spawn rival 8 0");
  await commands.run("kill hostile");
  expect(output).toHaveBeenLastCalledWith("1");
  expect(game.actorAt({ x: 6, y: 0 })).toBeUndefined();
  expect(game.actorAt({ x: 7, y: 0 })).toBe(5);
  expect(game.actorAt({ x: 8, y: 0 })).toBe(6);
  await commands.run("kill all");
  expect(output).toHaveBeenLastCalledWith("2");
  expect(Object.keys(game.state.location.entities)).toEqual(["1"]);
  expect(game.actorAt({ x: 0, y: 0 })).toBe(1);
  expect(game.actorAt({ x: 7, y: 0 })).toBeUndefined();
  expect(game.actorAt({ x: 8, y: 0 })).toBeUndefined();
  expect(game.state.core.time).toBe(0);
  await commands.run("kill all");
  expect(output).toHaveBeenLastCalledWith("0");
  await commands.run("xp 30");
  expect(output).toHaveBeenLastCalledWith("+30 (30)");
  await commands.run("level 2");
  expect(output).toHaveBeenLastCalledWith("2");
  expect(game.state.location.entities[1]?.progression?.xp).toBe(10);
  await commands.run("level 4");
  expect(output).toHaveBeenLastCalledWith("command.invalidLevel");
  await commands.run("time +2s");
  expect(game.state.core.time).toBe(200);
  await commands.run("log combat on");
  expect(setChannel).toHaveBeenCalledExactlyOnceWith("combat", true);
  await commands.run("replay save");
  await commands.run("replay load");
  expect(save).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledOnce();
});

it("reads typed flags and runs a local trigger with its condition and once marker", async () => {
  const base = asciiStart(["@."]);
  const game = createGame({
    content: effectContent,
    seed: "script-console",
    allowDevCommands: true,
    start: {
      ...base,
      location: {
        ...base.location,
        triggers: [
          {
            id: "console.test",
            on: { type: "enterCell", position: { x: 1, y: 0 } },
            once: true,
            if: { type: "flag", key: "test.enabled", equals: true },
            do: [{ type: "setFlag", key: "test.reward", value: 10 }],
          },
        ],
      },
    },
  });
  const output = vi.fn();
  const setChannel = vi.fn();
  const commands = createConsoleCommands({
    text: createTranslator("en", { "dev.result.flag": "{key}={value}" }),
    content: effectContent,
    activeGame: () => game,
    actorUnderPointer: () => undefined,
    execute(current, command) {
      const result = current.execute(command);
      if (!result.ok) {
        throw new ConsoleError(result.reason);
      }
      return result.events;
    },
    output,
    clear: () => {},
    setChannel,
    replaySave: () => {},
    replayLoad: async () => true,
  });
  await commands.run("flag test.enabled");
  expect(output).toHaveBeenLastCalledWith("dev.result.flagUnset");
  await commands.run("trigger console.test");
  expect(output).toHaveBeenLastCalledWith("dev.result.triggerSkipped");
  await commands.run("flag test.enabled true");
  expect(game.state.core.flags?.["test.enabled"]).toBe(true);
  await commands.run('flag title "two words"');
  await commands.run("trigger console.test");
  expect(output).toHaveBeenLastCalledWith("dev.result.triggered");
  await commands.run("trigger console.test");
  expect(output).toHaveBeenLastCalledWith("dev.result.triggerSkipped");
  output.mockClear();
  await commands.run("flags");
  expect(output.mock.calls).toEqual([
    ["test.enabled=true"],
    ["test.reward=10"],
    ['title="two words"'],
  ]);
  await commands.run("flag __proto__ true");
  expect(output).toHaveBeenLastCalledWith("command.invalidFlag");
  await commands.run("trigger unknown");
  expect(output).toHaveBeenLastCalledWith("command.unknownTrigger");
  await commands.run("log script on");
  expect(setChannel).toHaveBeenCalledExactlyOnceWith("script", true);
});
