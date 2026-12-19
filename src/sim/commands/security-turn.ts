import { chebyshevDistance } from "../core/geometry";
import { cellPoint } from "../core/grid";
import { Rng } from "../core/rng";
import type { GameEvent } from "../events/event";
import { effectiveStats } from "../rules/combat";
import { runEffects } from "../script/effects";
import type { ScriptContext } from "../script/effects";
import {
  hackAccessFlag,
  hackAttempts,
  hackGranted,
  hackLockedUntil,
  hackLockFlag,
  hackPrograms,
  scoreGuess,
  terminalPassword,
} from "../security/rules";
import type { HackInteraction } from "../security/types";
import { lockPlace, spendLock } from "../security/codes";
import type { Actor } from "../state/state";
import { terminalAt } from "../terminal/terminal";
import type { TerminalInteraction } from "../terminal/types";
import type { DevHackCommand, RejectedCommand, SecurityCommand } from "./command";

type DeviceDeps = Omit<ScriptContext, "subject" | "rng">;
type SecurityResult = { ok: true; events: GameEvent[] } | RejectedCommand;
type Close = { type: "endInteraction" };
type KeypadCommand = Extract<SecurityCommand, { type: `keypad${string}` }>;
type HackCommand = Extract<SecurityCommand, { type: `hack${string}` }>;

function keypad(
  actor: Actor,
  command: KeypadCommand | Close,
  context: ScriptContext,
): SecurityResult {
  const {
    state: { core, location },
    spatial,
  } = context;
  const { interaction, time: at } = core;
  if (interaction?.kind !== "keypad") {
    return { ok: false, reason: "command.noKeypad" };
  }
  if (command.type === "endInteraction") {
    delete core.interaction;
    return { ok: true, events: [] };
  }
  const door = location.doors?.[interaction.cell];
  const profile = door?.codeLock;
  if (!door || !profile) {
    return { ok: false, reason: "command.noKeypad" };
  }
  if (interaction.status === "open") {
    if (command.type === "keypadSubmit") {
      delete core.interaction;
    }
    return { ok: true, events: [] };
  }
  if ((door.codeLockedUntil ?? 0) > at) {
    return { ok: false, reason: "command.keypadLocked" };
  }
  if (command.type === "keypadPress") {
    if (!Number.isInteger(command.digit) || command.digit < 0 || command.digit > 9) {
      return { ok: false, reason: "command.keypadIncomplete" };
    }
    if (interaction.entered.length >= profile.length) {
      return { ok: true, events: [] };
    }
    core.interaction = {
      ...interaction,
      status: undefined,
      entered: interaction.entered + String(command.digit),
    };
    return { ok: true, events: [] };
  }
  if (command.type === "keypadClear") {
    core.interaction = {
      ...interaction,
      status: undefined,
      entered: command.backspace ? interaction.entered.slice(0, -1) : "",
    };
    return { ok: true, events: [] };
  }
  // Any digits sent to the lock are a guess, even when some of them are missing.
  const tried = interaction.entered.length > 0;
  const position = cellPoint(interaction.cell, location.width);
  if (interaction.entered !== core.flags?.[profile.codeKey]) {
    const lockout = profile.lockout ?? context.content.keypadLockout;
    let alarm = false;
    if (tried && lockout) {
      const failures = (door.codeFailures ?? 0) + 1;
      if (failures >= lockout.failures) {
        delete door.codeFailures;
        door.codeLockedUntil = Math.min(Number.MAX_SAFE_INTEGER, at + lockout.ticks);
        alarm = true;
      } else {
        door.codeFailures = failures;
      }
    }
    core.interaction = { ...interaction, status: "error", entered: "" };
    return {
      ok: true,
      events: [
        { type: "keypadRejected", actor: actor.id, at },
        ...(alarm ? [{ type: "keypadAlarm" as const, actor: actor.id, at, position }] : []),
        ...(tried && !alarm ? runEffects(profile.onError ?? [], context) : []),
      ],
    };
  }
  const place = lockPlace(context.content, location, interaction.cell, profile);
  const known = core.codes?.[profile.codeKey];
  if (known && place) {
    core.codes![profile.codeKey] = { ...known, location: location.id, place };
  }
  spendLock(core, profile, "opened");
  delete door.locked;
  delete door.codeFailures;
  delete door.codeLockedUntil;
  core.interaction = { ...interaction, status: "open", entered: "" };
  const events: GameEvent[] = [
    { type: "doorLockChanged", actor: actor.id, at, position, locked: false },
  ];
  if (!door.open && spatial.actorAt(position) === undefined) {
    door.open = true;
    location.tiles[interaction.cell] = door.openTile;
    events.push({ type: "doorOpened", actor: actor.id, at, position });
  }
  return { ok: true, events };
}

function openHack(
  actor: Actor,
  interaction: TerminalInteraction,
  context: ScriptContext,
): SecurityResult {
  const {
    state: { location, core },
    content,
    rng,
    trace,
  } = context;
  const device = location.entities[interaction.entityId];
  const settings = terminalAt(content, device)?.protection;
  const profile = settings && content.hackLevels?.[settings.level];
  if (
    !profile ||
    !device?.position ||
    !actor.position ||
    hackGranted(interaction.terminalId, context)
  ) {
    return { ok: false, reason: "command.noHack" };
  }
  const at = core.time;
  if (hackLockedUntil(interaction.terminalId, core) > at) {
    return { ok: false, reason: "command.hackLocked" };
  }
  const secret = settings.password
    ? terminalPassword(profile, core.meta.worldSeed, interaction.terminalId)
    : Array.from(
        { length: profile.length },
        () => profile.alphabet[rng.int(0, profile.alphabet.length - 1)],
      ).join("");
  core.interaction = {
    ...interaction,
    kind: "hack",
    secret,
    entered: "",
    attempts: [],
    attemptsLeft: hackAttempts(profile, effectiveStats(content, actor).intelligence),
    ...(chebyshevDistance(actor.position, device.position) > 1 ? { remote: true } : {}),
  };
  trace?.("hack", () => ({
    key: "dev.trace.hack.start",
    params: { terminal: interaction.terminalId },
  }));
  return { ok: true, events: [{ type: "hackStarted", actor: actor.id, at }] };
}

function useProgram(
  actor: Actor,
  session: HackInteraction,
  id: string,
  alphabet: string,
  context: ScriptContext,
): SecurityResult {
  const program = hackPrograms(context).find((entry) => entry.id === id);
  const used = session.used?.[id] ?? 0;
  if (!program || used >= program.uses) {
    return { ok: false, reason: "command.hackProgram" };
  }
  let next: HackInteraction = { ...session, used: { ...session.used, [id]: used + 1 } };
  switch (program.effect.type) {
    case "reveal": {
      const available = Array.from({ length: session.secret.length }, (_, index) => index).filter(
        (index) => session.revealed?.[index] === undefined,
      );
      if (!available.length) {
        return { ok: false, reason: "command.hackProgram" };
      }
      const index = context.rng.pick(available);
      next = { ...next, revealed: { ...next.revealed, [index]: session.secret[index]! } };
      break;
    }
    case "attempts": {
      next = { ...next, attemptsLeft: next.attemptsLeft + program.effect.amount };
      break;
    }
    case "exclude": {
      const previous = session.excluded ?? "";
      const choices = [...alphabet].filter(
        (symbol) => !session.secret.includes(symbol) && !previous.includes(symbol),
      );
      if (choices.length === 0) {
        return { ok: false, reason: "command.hackProgram" };
      }
      const excluded =
        previous + context.rng.shuffle(choices).slice(0, program.effect.count).join("");
      next = {
        ...next,
        excluded,
        entered: [...next.entered].filter((symbol) => !excluded.includes(symbol)).join(""),
      };
      break;
    }
  }
  const { core } = context.state;
  core.interaction = next;
  context.trace?.("hack", () => ({ key: "dev.trace.hack.program", params: { program: id } }));
  return { ok: true, events: [{ type: "hackProgramUsed", actor: actor.id, at: core.time }] };
}

function hack(
  actor: Actor,
  command: HackCommand | DevHackCommand | Close,
  context: ScriptContext,
): SecurityResult {
  const {
    state: { core, location },
    content,
    trace,
  } = context;
  const session = core.interaction;
  if (command.type === "hackStart" && session?.kind === "terminal") {
    return openHack(actor, session, context);
  }
  if (session?.kind !== "hack") {
    return { ok: false, reason: "command.noHack" };
  }
  if (command.type === "endInteraction") {
    if (!session.outcome && (session.attempts.length || Object.keys(session.used ?? {}).length)) {
      const level = terminalAt(content, location.entities[session.entityId])?.protection?.level;
      const timeout = level === undefined ? undefined : content.hackLevels?.[level]?.lockoutTicks;
      if (timeout) {
        (core.flags ??= {})[hackLockFlag(session.terminalId)] = Math.min(
          Number.MAX_SAFE_INTEGER,
          core.time + timeout,
        );
      }
    }
    core.interaction = {
      kind: "terminal",
      entityId: session.entityId,
      terminalId: session.terminalId,
    };
    return { ok: true, events: [] };
  }
  const protection = terminalAt(content, location.entities[session.entityId])?.protection;
  const profile = protection && content.hackLevels?.[protection.level];
  if (!profile || session.outcome || command.type === "hackStart") {
    return { ok: false, reason: "command.noHack" };
  }
  const allowed = (symbol: string) =>
    profile.alphabet.includes(symbol) && !session.excluded?.includes(symbol);
  if (command.type === "hackEdit") {
    if (
      command.symbol !== undefined &&
      (command.symbol.length !== 1 ||
        !allowed(command.symbol) ||
        session.entered.length >= profile.length)
    ) {
      return { ok: false, reason: "command.hackGuess" };
    }
    const entered =
      command.symbol === undefined
        ? session.entered.slice(0, -1)
        : session.entered + command.symbol;
    core.interaction = { ...session, entered };
    return { ok: true, events: [] };
  }
  if (command.type === "hackUseProgram") {
    return useProgram(actor, session, command.program, profile.alphabet, context);
  }
  const guess = command.type === "dev.hackWin" ? session.secret : command.guess;
  const finish = Math.max(core.time, actor.actor.nextActAt) + profile.attemptTicks;
  if (!Number.isSafeInteger(finish)) {
    return { ok: false, reason: "command.invalidTime" };
  }
  if (guess.length !== profile.length || ![...guess].every(allowed)) {
    return { ok: false, reason: "command.hackGuess" };
  }
  const at = core.time;
  const attempt = scoreGuess(session.secret, guess);
  const attemptsLeft = session.attemptsLeft - 1;
  const outcome =
    attempt.exact === profile.length ? "success" : attemptsLeft === 0 ? "failed" : undefined;
  actor.actor.nextActAt = finish;
  core.interaction = {
    ...session,
    entered: "",
    attemptsLeft,
    attempts: [...session.attempts, attempt],
    outcome,
  };
  const events: GameEvent[] = [{ type: "hackAttempted", actor: actor.id, at }];
  if (outcome === "success") {
    (core.flags ??= {})[hackAccessFlag(session.terminalId)] = true;
  } else if (outcome === "failed") {
    (core.flags ??= {})[hackLockFlag(session.terminalId)] = Math.min(
      Number.MAX_SAFE_INTEGER,
      finish + profile.lockoutTicks,
    );
    events.push(
      ...runEffects(protection?.onFailure ?? [], {
        ...context,
        emitter: location.entities[session.entityId],
      }),
    );
  }
  trace?.("hack", () => ({
    key: "dev.trace.hack.guess",
    params: { exact: attempt.exact, misplaced: attempt.misplaced, left: attemptsLeft },
  }));
  return { ok: true, events };
}

export function executeSecurity(
  actor: Actor,
  command: SecurityCommand | DevHackCommand | Close,
  dependencies: DeviceDeps,
): SecurityResult {
  const { core } = dependencies.state;
  const context = { ...dependencies, subject: actor, rng: new Rng(core.rng) };
  switch (command.type) {
    case "keypadPress":
    case "keypadClear":
    case "keypadSubmit":
      return keypad(actor, command, context);
    case "endInteraction":
      return core.interaction?.kind === "keypad"
        ? keypad(actor, command, context)
        : hack(actor, command, context);
    case "hackStart":
    case "hackEdit":
    case "hackGuess":
    case "hackUseProgram":
    case "dev.hackWin":
      return hack(actor, command, context);
  }
}
