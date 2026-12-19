import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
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
import {
  hackAccessFlag,
  hackLockedUntil,
  scoreGuess,
  terminalPassword,
} from "../sim/security/rules";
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

function wrong(secret: string) {
  return secret === "0000" ? "1111" : "0000";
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
    enter(game, wrong(code(game)));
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
    enter(game, wrong(code(game)));
    return run(game, { ...hero, type: "keypadSubmit" });
  };
  submit();
  expect(submit()).not.toContainEqual(expect.objectContaining({ type: "keypadAlarm" }));
  timers.length = 0;
  for (const digit of wrong(code(game))) {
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
  enter(game, wrong(code(game)));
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
    enter(game, wrong(code(game)));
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
  expect(game.state.core.time - at).toBe(hackLevels[1].attemptTicks);
  expect(events.some(({ actor }) => actor !== 1)).toBe(true);
  const later = [];
  while (puzzle(game).attemptsLeft > 0) {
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
  expect(term.toText()).toContain("Терминал заблокирован ещё на");
  expect(term.toText()).toContain("Заблокирован");
  expect(term.toText()).not.toContain("Доступ запрещён");
  expect(term.toText()).not.toContain("Введите пароль:");
  expect(term.toText()).not.toContain("[  ОК  ]");
  expect(term.toText()).not.toContain("█");
  expect(stack.wantsText).toBe(false);
  expect(term.toText()).toMatchSnapshot("terminal lockout popup");
  stack.handle({ type: "confirm" });
  stack.handle({ type: "openCharacter" });
  expect(game.snapshot()).toEqual(locked);
  stack.handle({ type: "cancel" });
  expect(game.state.core.interaction).toBeUndefined();
  run(game, { ...hero, type: "dev.advanceTime", ticks: until - game.state.core.time });
  run(game, { ...hero, type: "interact", target: store });
  run(game, { ...hero, type: "hackStart" });
  expect(puzzle(game).attempts).toEqual([]);
});

it("masks password input and keeps focus on the top popup until the error is acknowledged", () => {
  const game = factory("terminal-password-popup");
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
  expect(term.toText()).toMatchSnapshot("empty password popup");
  expect(term.cellAt(16, 10)).toMatchObject({ ch: "╔", bg: "terminalDialog" });
  expect(term.cellAt(66, 13)?.layers).toEqual([
    { color: "restDark", opacity: 0.35 },
    { color: "restDark", opacity: 0.65 },
  ]);
  expect(term.cellAt(25, 13)?.ch).toBe("█");
  paintCursor?.(false);
  stack.requestRender();
  expect(term.cellAt(25, 13)?.ch).toBe(" ");
  stack.handle({ type: "text", text: "wrong" });
  expect(term.toText()).toContain("•••••█");
  expect(term.toText()).not.toContain("wrong");
  stack.handle({ type: "confirm" });
  expect(stopped).toBe(2);
  expect(stack.wantsText).toBe(false);
  expect(term.toText()).toContain("Неправильный пароль. Попробуйте снова.");
  expect(term.toText()).toMatchSnapshot("wrong password popup");
  const rows = term.toText().split("\n");
  const buttonY = rows.findIndex((line) => line.includes("[  ОК  ]"));
  const buttonX = rows[buttonY]!.indexOf("[  ОК  ]");
  expect(term.cellAt(buttonX + 3, buttonY)).toMatchObject({
    fg: "terminalDialog",
    bg: "terminalError",
  });
  const shortcutsY = rows.findIndex((line) => line.includes("Руткит"));
  stack.handle({
    type: "pointer",
    kind: "click",
    cell: {
      x: rows[shortcutsY]!.indexOf("Руткит"),
      y: shortcutsY,
    },
  });
  expect(game.state.core.interaction?.kind).toBe("terminal");
  expect(term.toText()).toContain("Неправильный пароль.");
  stack.handle({ type: "text", text: "ignored" });
  stack.handle({ type: "confirm" });
  expect(stack.wantsText).toBe(true);
  expect(term.toText()).not.toContain("•");
  expect(term.toText()).not.toContain("Неправильный пароль.");
  stack.handle({ type: "confirm" });
  stack.handle({ type: "pointer", kind: "click", cell: { x: buttonX + 2, y: buttonY } });
  expect(stack.wantsText).toBe(true);
  const secret = terminalPassword(hackLevels[1], game.state.core.meta.worldSeed, terminalId);
  stack.handle({ type: "text", text: secret });
  stack.handle({ type: "confirm" });
  expect(game.state.core.flags?.[hackAccessFlag(terminalId)]).toBe(true);
  expect(term.toText()).not.toContain("Доступ запрещён");
  expect(stack.wantsText).toBe(false);
});

it("uses each available program once, records guesses and unlocks the warehouse with a replay", () => {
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
  const { attemptsLeft, secret } = puzzle(game);
  for (const program of ["read", "filter", "buffer"]) {
    run(game, { ...hero, type: "hackUseProgram", program });
    expect(game.execute({ ...hero, type: "hackUseProgram", program })).toEqual({
      ok: false,
      reason: "command.hackProgram",
    });
  }
  const [index, symbol] = Object.entries(puzzle(game).revealed ?? {})[0]!;
  expect(secret[Number(index)]).toBe(symbol);
  expect(puzzle(game).excluded).toHaveLength(1);
  expect(secret.includes(puzzle(game).excluded!)).toBe(false);
  expect(puzzle(game).attemptsLeft).toBe(attemptsLeft + 2);
  const other = [...hackLevels[1].alphabet].find(
    (symbol) => symbol !== secret[0] && symbol !== puzzle(game).excluded,
  )!;
  const guess = other + secret.slice(1);
  run(game, { ...hero, type: "hackGuess", guess });
  expect(puzzle(game).attempts).toEqual([scoreGuess(secret, guess)]);
  expect(mount(game).term.toText()).toMatchSnapshot("attempt history with programs");
  run(game, { ...hero, type: "hackGuess", guess: secret });
  expect(game.state.core.flags?.[hackAccessFlag(terminalId)]).toBe(true);
  run(game, { ...hero, type: "endInteraction" });
  run(game, { ...hero, type: "terminalAction", action: "open", confirmed: true });
  expect(doorAt(game.state.location, { x: 29, y: 6 })?.open).toBe(true);
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("restores the secret, draft entry and attempt history of a hack", () => {
  const saved = decodeSave(hackFixture, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { name, snapshot } = saved.value;
  const game = loadGame(snapshot, depotContent);
  const { stack, term } = mount(game);
  expect(term.toText()).toContain("3210 · на месте 0 · не там 4");
  expect(term.toText()).toContain("⟦ 0 1 · · ⟧");
  expect(decodeSave(encodeSave(name, game.snapshot()), depotContent)).toEqual(saved);
  stack.handle({ type: "text", text: "2" });
  stack.handle({ type: "text", text: "3" });
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("Комбинация верна");
  expect(puzzle(game).outcome).toBe("success");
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
  run(
    game,
    tryPassword(terminalPassword(hackLevels[1], game.state.core.meta.worldSeed, terminalId)),
  );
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

it("counts misplaced digits only after reserving all positional matches", () => {
  const digits = ["0", "1", "2"];
  const codes = digits.flatMap((a) =>
    digits.flatMap((b) => digits.flatMap((c) => digits.map((d) => a + b + c + d))),
  );
  const scored = codes.every((secret) =>
    codes.every((guess) => {
      const exact = [...secret].filter((value, index) => guess[index] === value).length;
      const shared = digits.reduce(
        (sum, digit) =>
          sum + Math.min(secret.split(digit).length - 1, guess.split(digit).length - 1),
        0,
      );
      const result = scoreGuess(secret, guess);
      return result.exact === exact && result.misplaced === shared - exact;
    }),
  );
  expect(scored).toBe(true);
  expect(scoreGuess("1123", "1211")).toMatchObject({ exact: 1, misplaced: 2 });
});
