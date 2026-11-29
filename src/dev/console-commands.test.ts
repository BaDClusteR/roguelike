import { expect, it, vi } from "vitest";
import { createTranslator } from "../i18n";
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

it("handles argument errors and optional coordinates and targets without leaving the command loop", async () => {
  const game = encounter(["@........"], { allowDevCommands: true });
  const output = vi.fn();
  const setChannel = vi.fn();
  const save = vi.fn();
  const load = vi.fn(async () => true);
  const commands = createConsoleCommands({
    text: createTranslator("en", {}),
    content: combatContent,
    activeGame: () => game,
    actorUnderPointer: () => game.actorAt({ x: 5, y: 0 }),
    execute(current, command) {
      const result = current.execute(command);
      if (!result.ok) {
        throw new ConsoleError(result.reason);
      }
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
  await commands.run("time +2s");
  expect(game.state.core.time).toBe(200);
  await commands.run("log combat on");
  expect(setChannel).toHaveBeenCalledExactlyOnceWith("combat", true);
  await commands.run("replay save");
  await commands.run("replay load");
  expect(save).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledOnce();
});
