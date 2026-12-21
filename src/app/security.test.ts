import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { hackWords } from "../content/hack-words";
import { Rng, createRngState } from "../sim/core/rng";
import { choosePassword, createDump } from "../sim/security/dump";
import { hackLevels, labCodeKey, readerProgram, warehouseGateTag } from "../content/security";
import { terminals } from "../content/terminals";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { lightField, lightTone } from "../sim/rules/light";
import { doorAt } from "../sim/rules/terrain";
import { decodeSave, encodeSave } from "../sim/save/codec";
import hackFixture from "../sim/save/examples/v13.json?raw";
import { hackAccessFlag, hackLockedUntil, terminalPassword } from "../sim/security/rules";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import type { ContentRegistry } from "../sim/templates";
import { buildLocation } from "../sim/world/build-location";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createWorldScreen } from "../ui/screens/world-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import { opposite, wallByDoor } from "../ui/wall-mounts";
import { step } from "../sim/core/geometry";
import { scriptText } from "../ui/script-text";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const hero = { actor: 1 } as const;
const text = createTranslator("ru", ruMessages, ruLexicon);
const lock = { x: 7, y: 3 };
const store = { x: 29, y: 8 };
const terminalId = "terminal.warehouse";
const factory = (seed: string) => createDepotGame(seed, { allowDevCommands: true });

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.events;
}

function code(game: Game) {
  const value = game.state.core.flags?.[labCodeKey];
  if (typeof value !== "string") {
    throw new Error("Missing laboratory door code.");
  }
  return value;
}

function keypad(game: Game) {
  run(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  run(game, { ...hero, type: "dev.goto", location: "location.lab.basement" });
  run(game, { ...hero, type: "dev.teleport", to: { x: 6, y: 3 } });
  run(game, { ...hero, type: "interact", target: lock });
}

function enter(game: Game, digits: string) {
  for (const digit of digits) {
    run(game, { ...hero, type: "keypadPress", digit: Number(digit) });
  }
}

function warehouse(game: Game) {
  run(game, { ...hero, type: "dev.goto", location: "location.settlement" });
  run(game, { ...hero, type: "dev.teleport", to: { x: 29, y: 7 } });
  run(game, { ...hero, type: "interact", target: store });
}

function puzzle(game: Game) {
  const session = game.state.core.interaction;
  if (session?.kind !== "hack") {
    throw new Error("Expected a hack session.");
  }
  return session;
}

/** A word of the right length that opens nothing. */
function wrong(secret: string) {
  return (secret.startsWith("Ъ") ? "Ы" : "Ъ").repeat(secret.length);
}

function wrongCode(code: string) {
  return code === "0000" ? "1111" : "0000";
}

/** The password this world gave to a terminal. */
function passwordOf(game: Game) {
  return terminalPassword(depotContent, game.state.core.meta.worldSeed, terminalId)!;
}

/** The lamps at the sides of the keypad stay over the keys, on the row of the mistakes. */
function lampColor(term: MemoryTerminal, side: "left" | "right") {
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("▪ ▪ ▪"));
  const colors = new Set<string>();
  for (
    let x = side === "left" ? 0 : term.cols / 2;
    x < (side === "left" ? 40 : term.cols);
    x += 1
  ) {
    for (const { color } of term.cellAt(x, y)?.layers ?? []) {
      if (/^pad(?:Lamp|Open|Alarm)/u.test(color)) {
        colors.add(color);
      }
    }
  }
  expect(colors.size).toBe(1);
  return [...colors][0];
}

function mount(game: Game, options?: Parameters<typeof createWorldScreen>[4]) {
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text, options));
  return { term, stack };
}

it("prints the seeded lab door code in its mail for fifty seeds", () => {
  const distinct = new Set<string>();
  for (let seed = 0; seed < 50; seed += 1) {
    const game = factory(String(seed));
    run(game, { ...hero, type: "dev.goto", location: "location.lab.basement" });
    const key = doorAt(game.state.location, lock)?.codeLock?.codeKey;
    expect(key).toBe(labCodeKey);
    expect(code(game)).toMatch(/^\d{4}$/u);
    expect(scriptText(text, depotContent, game.state, terminals["terminal.lab"].mail[0])).toContain(
      `Код служебной двери — ${code(game)}.`,
    );
    distinct.add(code(game));
  }
  expect(distinct.size).toBeGreaterThan(40);
});

it("locks out repeated keypad errors, recovers in game time and opens with the saved code", () => {
  const recording = recordGame(factory("lockout"));
  const game = recording.game;
  keypad(game);
  for (let trial = 0; trial < 3; trial += 1) {
    enter(game, wrongCode(code(game)));
    expect(run(game, { ...hero, type: "keypadSubmit" })).toContainEqual(
      expect.objectContaining({ type: "keypadRejected" }),
    );
    expect(doorAt(game.state.location, lock)?.locked).toBe(true);
  }
  const until = doorAt(game.state.location, lock)?.codeLockedUntil;
  if (until === undefined) {
    throw new Error("Expected the keypad to be locked out.");
  }
  expect(until - game.state.core.time).toBe(1500);
  expect(game.execute({ ...hero, type: "keypadPress", digit: 0 })).toEqual({
    ok: false,
    reason: "command.keypadLocked",
  });
  run(game, { ...hero, type: "endInteraction" });
  run(game, { ...hero, type: "dev.advanceTime", ticks: until - game.state.core.time });
  run(game, { ...hero, type: "interact", target: lock });
  enter(game, code(game));
  run(game, { ...hero, type: "keypadSubmit" });
  expect(game.state.core.interaction).toMatchObject({ kind: "keypad", status: "open" });
  expect(doorAt(game.state.location, lock)).toMatchObject({ open: true });
  expect(doorAt(game.state.location, lock)?.locked).toBeUndefined();
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("cries out when someone guesses the code: the panel blinks three times, the lock glows and beeps", () => {
  const recording = recordGame(factory("alarm"));
  const game = recording.game;
  keypad(game);
  const timers: { ms: number; finish: () => void }[] = [];
  const schedule = (ms: number, finish: () => void) => {
    const timer = { ms, finish };
    timers.push(timer);
    return () => void timers.splice(timers.indexOf(timer), timers.includes(timer) ? 1 : 0);
  };
  const { term, stack } = mount(game, { scheduleKeypad: schedule });
  const submit = () => {
    enter(game, wrongCode(code(game)));
    return run(game, { ...hero, type: "keypadSubmit" });
  };
  submit();
  expect(submit()).not.toContainEqual(expect.objectContaining({ type: "keypadAlarm" }));
  timers.length = 0;
  for (const digit of wrongCode(code(game))) {
    stack.handle({ type: "text", text: digit });
  }
  stack.handle({ type: "confirm" });
  expect(game.lastNoise()).toMatchObject({ position: lock, peak: 36 });
  expect(game.state.core.log.slice(-2).map(({ key }) => key)).toEqual([
    "log.keypadAlarm",
    "log.noiseAnswered",
  ]);
  // Three red blinks, and the panel lets the Courier run.
  const lit: boolean[] = [];
  for (let next = timers.shift(); next; next = timers.shift()) {
    stack.requestRender();
    if (next.ms !== 140) {
      lit.push(lampColor(term, "right") === "padAlarm");
    }
    next.finish();
  }
  expect(lit).toEqual([true, false, true, false, true, false]);
  expect(game.state.core.interaction).toBeUndefined();
  stack.requestRender();
  expect(term.toText()).toContain("Замок пронзительно запищал.");
  // The lock glows red where it hangs and keeps calling for a few seconds.
  const glow = () => {
    const field = lightField(depotContent, game.state.location, game.state.core.time);
    return field.kind[lock.y * game.state.location.width + lock.x];
  };
  expect(glow()).toBe(lightTone.alarm);
  const beeps = run(game, { ...hero, type: "dev.advanceTime", ticks: 3 * TICKS_PER_SECOND });
  expect(
    beeps.filter((event) => event.type === "noiseEmitted" && event.kind === "alarm"),
  ).toHaveLength(3);
  run(game, { ...hero, type: "dev.advanceTime", ticks: 5 * TICKS_PER_SECOND });
  expect(glow()).not.toBe(lightTone.alarm);
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("answers to guessing at the locks of old saves, which have no limit of their own", () => {
  const game = factory("old-lock");
  keypad(game);
  expect(doorAt(game.state.location, lock)?.codeLock).not.toHaveProperty("lockout");
  enter(game, wrongCode(code(game)));
  run(game, { ...hero, type: "keypadSubmit" });
  expect(doorAt(game.state.location, lock)?.codeFailures).toBe(1);
  const decoded = decodeSave(encodeSave("one error", game.snapshot()), depotContent);
  expect(decoded.ok).toBe(true);
});

it("counts an incomplete code as a guess, but not a bare press of the enter key", () => {
  const game = factory("short-code");
  keypad(game);
  run(game, { ...hero, type: "keypadSubmit" });
  expect(doorAt(game.state.location, lock)?.codeFailures).toBeUndefined();
  for (let trial = 0; trial < 3; trial += 1) {
    enter(game, "1");
    run(game, { ...hero, type: "keypadSubmit" });
  }
  expect(doorAt(game.state.location, lock)?.codeLockedUntil).toBeDefined();
});

it("opens the keypad with a step into the lock beside the door, and flashes it red in an alarm", () => {
  const game = factory("bump-lock");
  run(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  run(game, { ...hero, type: "dev.goto", location: "location.lab.basement" });
  run(game, { ...hero, type: "dev.teleport", to: { x: 6, y: 3 } });
  let paint: ((progress: number | undefined) => void) | undefined;
  const { term, stack } = mount(game, {
    animateFire: (callback) => {
      paint = callback;
      return () => {};
    },
  });
  const eye = game.state.location.entities[1]!.position!;
  const panel = wallByDoor(depotContent, game.state.location, lock, eye, () => false)!;
  const front = step(panel.point, panel.side);
  run(game, { ...hero, type: "dev.teleport", to: front });
  stack.requestRender();
  stack.handle({ type: "move", direction: opposite[panel.side] });
  expect(game.state.core.interaction).toMatchObject({ kind: "keypad" });
  for (let trial = 0; trial < 3; trial += 1) {
    enter(game, "1");
    run(game, { ...hero, type: "keypadSubmit" });
  }
  stack.handle({ type: "cancel" });
  const shown = () => {
    const rows = term.toText().split("\n");
    const y = rows.findIndex((row) => row.includes("@"));
    const x = rows[y]!.indexOf("@");
    return term.cellAt(x + panel.point.x - front.x, y + panel.point.y - front.y)?.fg;
  };
  const time = game.state.core.time;
  paint?.(0.25 / 64);
  expect(shown()).toBe("alarmLight");
  paint?.(1.5 / 64);
  expect(shown()).toBe("alarmGlow");
  expect(game.state.core.time).toBe(time);
});

it("supports mouse and keyboard keypad entry and restores the partial input from a save", () => {
  const game = factory("keypad-ui");
  keypad(game);
  const { term, stack } = mount(game);
  expect(term.toText()).toMatchSnapshot("empty keypad");
  const lines = term.toText().split("\n");
  const y = lines.findIndex((line) => line.trim() === "5");
  const x = lines[y]!.indexOf("5");
  stack.handle({ type: "pointer", kind: "click", cell: { x, y } });
  stack.handle({ type: "text", text: "0" });
  stack.handle({ type: "editText", key: "backspace" });
  expect(game.state.core.interaction).toMatchObject({ kind: "keypad", entered: "5" });
  const decoded = decodeSave(encodeSave("half code", game.snapshot()), depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const resumed = loadGame(decoded.value.snapshot, depotContent);
  const reloaded = mount(resumed);
  expect(reloaded.term.toText()).toMatchSnapshot("restored input");
  reloaded.stack.handle({ type: "editText", key: "backspace" });
  for (const digit of code(resumed)) {
    reloaded.stack.handle({ type: "text", text: digit });
  }
  reloaded.stack.handle({ type: "confirm" });
  expect(reloaded.term.toText()).not.toContain("Замок открыт");
  expect(reloaded.term.toText()).toMatchSnapshot("open");
});

it("blinks four times on incomplete and correct codes without advancing the world", () => {
  const game = factory("keypad-leds");
  keypad(game);
  let clear: (() => void) | undefined;
  const { term, stack } = mount(game, {
    scheduleKeypad(ms, finish) {
      // The lamps blink every 200 ms; the keys and the pen have timers of their own.
      if (ms !== 200) {
        return () => undefined;
      }
      clear = finish;
      return () => {
        clear = undefined;
      };
    },
  });
  const lit = () => [lampColor(term, "left"), lampColor(term, "right")];
  const typeCode = (digits: string) => {
    for (const digit of digits) {
      stack.handle({ type: "text", text: digit });
    }
    stack.handle({ type: "confirm" });
  };
  const at = game.state.core.time;
  const off = ["padLampGreen", "padLampRed"];
  expect(lit()).toEqual(off);
  const pulses = (index: number, color: string) => {
    for (let phase = 0; phase <= 7; phase += 1) {
      expect(lit()[index]).toBe(phase % 2 === 0 ? color : off[index]);
      if (phase < 7) {
        expect(clear).toBeDefined();
        clear?.();
        stack.requestRender();
      }
    }
  };
  typeCode("1");
  expect(game.state.core.interaction).toMatchObject({ kind: "keypad", status: "error" });
  expect(doorAt(game.state.location, lock)?.codeFailures).toBe(1);
  pulses(1, "padAlarm");
  typeCode(code(game));
  pulses(0, "padOpen");
  expect(game.state.core.time).toBe(at);
  expect(game.state.core.interaction).toMatchObject({ kind: "keypad", status: "open" });
});

it("counts mistakes with three silent lamps", () => {
  const game = factory("amber-keypad");
  keypad(game);
  const { term } = mount(game);
  const mistakes = () => {
    const rows = term.toText().split("\n");
    const y = rows.findIndex((row) => row.includes("▪ ▪ ▪"));
    const x = rows[y]!.indexOf("▪");
    return [0, 2, 4].filter((step) => term.cellAt(x + step, y)?.fg === "warn").length;
  };
  expect(mistakes()).toBe(0);
  for (let count = 1; count <= 3; count += 1) {
    enter(game, wrongCode(code(game)));
    run(game, { ...hero, type: "keypadSubmit" });
    term.resize(80, 25 + (count % 2));
    expect(mistakes()).toBe(count);
  }
  expect(term.toText()).not.toMatch(/Введите|Осталось|Блокировка|Код/u);
});

it("advances the world on guesses, blocks the warehouse after failure and retries after the deadline", () => {
  const game = factory("hack-lockout");
  warehouse(game);
  expect(
    game.execute({ ...hero, type: "terminalAction", action: "open", confirmed: true }),
  ).toMatchObject({
    ok: false,
    reason: "command.terminalDenied",
  });
  run(game, { ...hero, type: "hackStart" });
  const at = game.state.core.time;
  const guess = wrong(puzzle(game).secret);
  const events = run(game, { ...hero, type: "hackGuess", guess });
  expect(game.state.core.time - at).toBe(hackLevels[1].ticks.guess);
  expect(events.some(({ actor }) => actor !== 1)).toBe(true);
  const later = [];
  while (!puzzle(game).outcome) {
    later.push(...run(game, { ...hero, type: "hackGuess", guess }));
  }
  expect(puzzle(game).outcome).toBe("failed");
  expect(game.state.core.log.some(({ key }) => key === "terminal.warehouse.alarm")).toBe(true);
  expect(later).not.toContainEqual(
    expect.objectContaining({ type: "noiseEmitted", kind: "alarm" }),
  );
  const until = hackLockedUntil(terminalId, game.state.core);
  expect(until - game.state.core.time).toBe(hackLevels[1].lockoutTicks);
  run(game, { ...hero, type: "endInteraction" });
  expect(game.execute({ ...hero, type: "hackStart" })).toEqual({
    ok: false,
    reason: "command.hackLocked",
  });
  const { term, stack } = mount(game);
  const locked = game.snapshot();
  expect(term.toText()).toContain("ЗАКРЫТО");
  expect(term.toText()).toContain("ещё 30 с");
  expect(term.toText()).toContain("Защита заметила взлом.");
  expect(stack.wantsText).toBe(false);
  expect(term.toText()).toMatchSnapshot("terminal lockout");
  stack.handle({ type: "confirm" });
  stack.handle({ type: "openCharacter" });
  expect(game.snapshot()).toEqual(locked);
  stack.handle({ type: "cancel" });
  expect(game.state.core.interaction).toBeUndefined();
  run(game, { ...hero, type: "dev.advanceTime", ticks: until - game.state.core.time });
  run(game, { ...hero, type: "interact", target: store });
  run(game, { ...hero, type: "hackStart" });
  expect(puzzle(game)).toMatchObject({ alarm: 0 });
  expect(puzzle(game).tried).toBeUndefined();
});

it("shows the answers of the terminal in the field itself and starts a new try with a letter", () => {
  const game = factory("terminal-password");
  warehouse(game);
  let paintCursor: ((visible: boolean) => void) | undefined;
  let stopped = 0;
  const { stack, term } = mount(game, {
    blinkTerminalCursor(halfPeriod, paint) {
      expect(halfPeriod).toBe(500);
      paintCursor = paint;
      return () => {
        stopped += 1;
      };
    },
  });
  expect(stack.wantsText).toBe(true);
  expect(term.toText()).toMatchSnapshot("empty password field");
  expect(term.toText()).toContain("█");
  paintCursor?.(false);
  stack.requestRender();
  expect(term.toText()).not.toContain("█");
  // The layout of the keyboard does not matter: the letters go by the places of the keys.
  stack.handle({ type: "text", text: "f", code: "KeyF" });
  stack.handle({ type: "text", text: "ж" });
  expect(term.toText()).toContain("●●");
  stack.handle({ type: "confirm" });
  expect(stopped).toBeGreaterThan(0);
  expect(term.toText()).toContain("Неправильный пароль.");
  expect(term.toText()).toMatchSnapshot("wrong password");
  expect(game.state.core.interaction?.kind).toBe("terminal");
  stack.handle({ type: "text", text: "А" });
  expect(term.toText()).not.toContain("Неправильный пароль.");
  expect(term.toText()).toContain("Неверных попыток: 1");
  stack.handle({ type: "editText", key: "backspace" });
  for (const letter of passwordOf(game)) {
    stack.handle({ type: "text", text: letter.toLowerCase() });
  }
  stack.handle({ type: "confirm" });
  expect(game.state.core.flags?.[hackAccessFlag(terminalId)]).toBe(true);
  expect(stack.wantsText).toBe(false);
  expect(term.toText()).toContain("Управление дверью склада");
});

it("meets the owner of a personal terminal by name and everybody else with a lock", () => {
  const game = factory("terminal-owner");
  run(game, { ...hero, type: "dev.terminal", terminal: "terminal.storekeeper" });
  const paints: ((progress: number | undefined) => void)[] = [];
  const { stack, term } = mount(game, {
    animateTerminalText(_, paint) {
      paints.push(paint);
      return () => {};
    },
  });
  expect(term.toText()).toContain("СУХАРЕВА");
  expect(term.toText()).toMatchSnapshot("personal terminal");
  const seed = game.state.core.meta.worldSeed;
  stack.handle({
    type: "text",
    text: terminalPassword(depotContent, seed, "terminal.storekeeper")!,
  });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Здравствуйте, Нина Павловна.");
  expect(term.toText()).not.toContain("Пересчёт");
  paints.at(-1)!(undefined);
  stack.requestRender();
  expect(term.toText()).toContain("Пересчёт");
});

it("reads the memory: turns, snapshots, programs and wrong words until the password, with a replay", () => {
  const recording = recordGame(factory("hack-programs"));
  const game = recording.game;
  run(game, { ...hero, type: "dev.setFlag", key: readerProgram, value: true });
  run(game, {
    ...hero,
    type: "dev.quest",
    effect: { type: "startQuest", quest: "quest.technician" },
  });
  run(game, {
    ...hero,
    type: "dev.quest",
    effect: { type: "finishQuest", quest: "quest.technician", status: "done" },
  });
  warehouse(game);
  run(game, { ...hero, type: "hackStart" });
  const { secret, blocks } = puzzle(game);
  expect(secret).toBe(passwordOf(game));
  const started = game.state.core.time;
  run(game, { ...hero, type: "hackTurn", block: 1, delta: 1 });
  expect(puzzle(game).blocks[1]!.dial).toBe((blocks[1]!.dial + 1) % 8);
  run(game, { ...hero, type: "hackTurn", block: 1, delta: -1 });
  expect(puzzle(game)).toMatchObject({ alarm: 2, blocks });
  run(game, { ...hero, type: "hackShot" });
  expect(puzzle(game).alarm).toBe(5);
  expect(game.state.core.time - started).toBe(2 * 50 + 100);

  for (const program of ["read", "filter", "buffer"]) {
    const use = { ...hero, type: "hackUseProgram", program, block: 0 } as const;
    run(game, use);
    expect(game.execute(use)).toEqual({ ok: false, reason: "command.hackProgram" });
  }
  const after = puzzle(game);
  expect(after.alarm).toBe(5);
  expect(after.blocks[0]!.dial).toBe(after.blocks[0]!.real);
  expect(after.blocks[after.warm!]!.words.some(({ word }) => word === secret)).toBe(true);

  const { stack, term } = mount(game);
  for (const letter of wrong(secret)) {
    stack.handle({ type: "text", text: letter });
  }
  stack.handle({ type: "confirm" });
  expect(puzzle(game)).toMatchObject({ alarm: 11, tried: [wrong(secret)] });
  expect(term.toText()).toContain("Не подошло.");
  expect(decodeSave(encodeSave("hack", game.snapshot()), depotContent).ok).toBe(true);
  expect(term.toText()).toMatchSnapshot("dump of memory");
  // Two clicks on the ends of a word type it in.
  const own = puzzle(game).blocks[0]!;
  const { word } = own.words[0]!;
  const lines = term.toText().split("\n");
  const y = lines.findIndex((line) => line.includes(word));
  const x = lines[y]!.indexOf(word);
  stack.handle({ type: "pointer", kind: "click", cell: { x, y } });
  stack.handle({ type: "pointer", kind: "click", cell: { x: x + word.length - 1, y } });
  expect(term.cellAt(x, y)?.bg).toBe("warn");
  for (let index = 0; index < word.length; index += 1) {
    stack.handle({ type: "editText", key: "backspace" });
  }
  for (const letter of secret) {
    stack.handle({ type: "text", text: letter });
  }
  stack.handle({ type: "confirm" });
  expect(puzzle(game).outcome).toBe("success");
  expect(term.toText()).toContain("Доступ открыт.");
  expect(game.state.core.flags?.[hackAccessFlag(terminalId)]).toBe(true);
  stack.handle({ type: "confirm" });
  run(game, { ...hero, type: "terminalAction", action: "open", confirmed: true });
  expect(doorAt(game.state.location, { x: 29, y: 6 })?.open).toBe(true);
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("returns to the terminal from a hack with digits in an older save", () => {
  const saved = decodeSave(hackFixture, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { name, snapshot } = saved.value;
  const game = loadGame(snapshot, depotContent);
  expect(game.state.core.interaction?.kind).toBe("terminal");
  expect(decodeSave(encodeSave(name, game.snapshot()), depotContent)).toEqual(saved);
  run(game, { ...hero, type: "hackStart" });
  expect(puzzle(game).blocks).toHaveLength(3);
});

it("keeps selected mail and actions protected when the rest of the terminal is public", () => {
  const start = asciiStart(["@."], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    ".": { tile: 0 },
  });
  start.location.entities[2] = { id: 2, position: { x: 1, y: 0 }, terminal: "terminal.fixture" };
  const content: ContentRegistry = {
    ...depotContent,
    terminals: {
      "terminal.fixture": {
        nameKey: "fixture",
        mail: [terminals["terminal.settlement"].mail[0]],
        actions: [terminals["terminal.settlement"].actions[0]],
        protection: { level: 1, mail: ["relay"], actions: ["download"] },
      },
    },
  };
  const game = createGame({ start, content, seed: "partial" });
  run(game, { ...hero, type: "interact", target: 2 });
  expect(game.execute({ ...hero, type: "terminalReadMail", mail: "relay" })).toMatchObject({
    ok: false,
    reason: "command.terminalUnavailable",
  });
  const download = { ...hero, type: "terminalAction", action: "download" } as const;
  expect(game.execute(download)).toMatchObject({
    ok: false,
    reason: "command.terminalUnavailable",
  });
  run(game, { ...hero, type: "hackStart" });
  run(game, { ...hero, type: "hackGuess", guess: puzzle(game).secret });
  run(game, { ...hero, type: "endInteraction" });
  run(game, { ...hero, type: "terminalReadMail", mail: "relay" });
  run(game, download);
  expect(game.state.core.flags?.[readerProgram]).toBe(true);
});

it("does not seal the player inside the warehouse when upgrading an old settlement", () => {
  const game = factory("warehouse-upgrade");
  run(game, { ...hero, type: "dev.goto", location: "location.settlement" });
  const original = game.snapshot();
  const entry = original.core.world!.locations["location.settlement"]!;
  if (entry.source.kind !== "map") {
    throw new Error("Missing settlement map.");
  }
  const blueprint = entry.source.map;
  const former = {
    ...blueprint,
    features: blueprint.features.filter(({ x, y }) => x < 27 || y > 6),
    terminals: blueprint.terminals?.filter(({ templateId }) => templateId !== terminalId),
    doors: blueprint.doors?.filter(({ tag }) => tag !== warehouseGateTag),
    floorItems: blueprint.floorItems?.filter(({ position }) => position.y >= 6),
  };
  original.core.world!.locations[entry.id] = { ...entry, source: { kind: "map", map: former } };
  const before = buildLocation(former);
  const source = original.locations.find(({ id }) => id === entry.id)!;
  source.entities[1]!.position = { x: 30, y: 3 };
  for (const { id, terminal } of Object.values(source.entities)) {
    if (terminal === terminalId) {
      delete source.entities[id];
    }
  }
  const old = {
    ...original,
    locations: original.locations.map((map) =>
      map === source ? { ...source, tiles: before.tiles, doors: before.doors } : map,
    ),
  };
  const upgraded = upgradeDepotSave(old);
  const map = upgraded.locations.find(({ id }) => id === entry.id)!;
  expect(doorAt(map, { x: 29, y: 6 })).toMatchObject({ locked: true });
  expect(
    Object.values(map.entities).filter(({ terminal }) => terminal === terminalId),
  ).toHaveLength(1);
  const { x, y } = map.entities[1]!.position!;
  expect(x < 27 || y > 6).toBe(true);
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
});

it("accepts the seeded password and toggles the warehouse door only when the doorway is clear", () => {
  const recording = recordGame(factory("warehouse-password"));
  const game = recording.game;
  warehouse(game);
  const tryPassword = (password: string) =>
    ({ ...hero, type: "terminalPassword", password }) as const;
  const before = game.snapshot();
  expect(game.execute(tryPassword("arbitrarily long wrong password"))).toMatchObject({
    ok: false,
    reason: "command.wrongPassword",
  });
  expect(game.snapshot()).toEqual(before);
  run(game, tryPassword(passwordOf(game)));
  const door = { x: 29, y: 6 };
  const toggle = { ...hero, type: "terminalAction", action: "open" } as const;
  expect(run(game, toggle)).toContainEqual(
    expect.objectContaining({ type: "doorOpened", position: door }),
  );
  expect(game.lastNoise()?.position).toEqual(door);
  expect(doorAt(game.state.location, door)?.open).toBe(true);

  const snapshot = game.snapshot();
  const settlement = snapshot.locations.find(({ id }) => id === game.state.location.id)!;
  const itemId = snapshot.core.nextId++;
  settlement.entities[itemId] = {
    id: itemId,
    position: door,
    item: { id: itemId, templateId: "item.pipe", count: 1 },
  };
  const blocked = loadGame(snapshot, depotContent);
  expect(blocked.execute(toggle)).toMatchObject({
    ok: false,
    messageKey: "ui.terminal.doorBlocked",
  });
  expect(blocked.snapshot()).toEqual(snapshot);

  expect(run(game, toggle)).toContainEqual(
    expect.objectContaining({
      type: "terminalActionCompleted",
      resultKey: "terminal.warehouse.closed.result",
    }),
  );
  expect(doorAt(game.state.location, door)).toMatchObject({ open: false, locked: true });
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay).toEqual(recording.replay());
  expect(replayScenario(factory, replay!).hash).toBe(stateHash(game.state));
});

it("never gives a password away by its length: every theme has a twin of every word", () => {
  const { themes, service } = hackWords;
  for (const { words } of themes) {
    for (const word of words) {
      const twins = [...service, ...themes.flatMap((theme) => theme.words)].filter(
        (other) => other.length === word.length && !(words as readonly string[]).includes(other),
      );
      expect(twins.length, word).toBeGreaterThan(0);
    }
  }
  for (let index = 0; index < 200; index += 1) {
    const rng = new Rng(createRngState(`words-${index}`));
    const { secret, hintKey } = choosePassword(hackWords, rng);
    const words = createDump(hackWords, secret, hintKey, rng).flatMap((block) => block.words);
    const twins = words.filter(({ word }) => word.length === secret.length);
    expect(twins.length).toBeGreaterThan(1);
  }
});
