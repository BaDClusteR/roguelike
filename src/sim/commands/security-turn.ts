import { chebyshevDistance } from "../core/geometry";
import { cellPoint } from "../core/grid";
import { Rng } from "../core/rng";
import type { GameEvent } from "../events/event";
import { effectiveStats } from "../rules/combat";
import { runEffects } from "../script/effects";
import type { ScriptContext } from "../script/effects";
import {
  hackAccessFlag,
  hackGranted,
  hackLockedUntil,
  hackLockFlag,
  hackPrograms,
} from "../security/rules";
import type { HackBlock, HackInteraction, HackMove } from "../security/types";
import {
  alarmLimit,
  choosePassword,
  createDump,
  DIAL_STEPS,
  freshSnapshot,
  isDumpWord,
  seededPassword,
  washBlock,
} from "../security/dump";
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
  const words = content.hackWords;
  if (
    !profile ||
    !words ||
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
  const { secret, hintKey } = settings.password
    ? seededPassword(words, core.meta.worldSeed, interaction.terminalId)
    : choosePassword(words, rng);
  core.interaction = {
    ...interaction,
    kind: "hack",
    secret,
    hintKey,
    blocks: createDump(words, secret, hintKey, rng),
    alarm: 0,
    limit: alarmLimit(profile, effectiveStats(content, actor).technique),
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
  command: Extract<HackCommand, { type: "hackUseProgram" }>,
  context: ScriptContext,
): SecurityResult {
  const { program: id, block: index } = command;
  const program = hackPrograms(context).find((entry) => entry.id === id);
  const used = session.used?.[id] ?? 0;
  const block = session.blocks[index];
  if (!program || used >= program.uses || !block) {
    return { ok: false, reason: "command.hackProgram" };
  }
  let change: Partial<HackInteraction>;
  switch (program.effect) {
    case "align": {
      if (block.dial === block.real) {
        return { ok: false, reason: "command.hackAligned" };
      }
      change = { blocks: replaceBlock(session, index, { ...block, dial: block.real }) };
      break;
    }
    case "wash": {
      change = { blocks: replaceBlock(session, index, washBlock(block, context.rng)) };
      break;
    }
    case "warm": {
      change = {
        warm: session.blocks.findIndex(({ words }) =>
          words.some(({ word }) => word === session.secret),
        ),
      };
      break;
    }
  }
  const { core } = context.state;
  core.interaction = { ...session, ...change, used: { ...session.used, [id]: used + 1 } };
  context.trace?.("hack", () => ({ key: "dev.trace.hack.program", params: { program: id } }));
  return { ok: true, events: [{ type: "hackProgramUsed", actor: actor.id, at: core.time }] };
}

function replaceBlock(session: HackInteraction, index: number, block: HackBlock) {
  return session.blocks.map((entry, at) => (at === index ? block : entry));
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
    if (!session.outcome && (session.alarm > 0 || Object.keys(session.used ?? {}).length)) {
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
  if (command.type === "hackUseProgram") {
    return useProgram(actor, session, command, context);
  }
  let next: HackInteraction;
  let move: HackMove;
  let noisy = true;
  if (command.type === "hackTurn") {
    const block = session.blocks[command.block];
    if (!block || (command.delta !== 1 && command.delta !== -1)) {
      return { ok: false, reason: "command.noHack" };
    }
    const dial = (block.dial + command.delta + DIAL_STEPS) % DIAL_STEPS;
    next = { ...session, blocks: replaceBlock(session, command.block, { ...block, dial }) };
    move = "turn";
  } else if (command.type === "hackShot") {
    next = { ...session, blocks: session.blocks.map((block) => freshSnapshot(block, context.rng)) };
    move = "shot";
  } else {
    const guess = command.type === "dev.hackWin" ? session.secret : command.guess;
    if (guess.length !== session.secret.length || !isDumpWord(guess)) {
      return { ok: false, reason: "command.hackGuess" };
    }
    move = "guess";
    noisy = guess !== session.secret;
    next = noisy
      ? { ...session, tried: [...(session.tried ?? []), guess] }
      : { ...session, outcome: "success" };
  }
  const finish = Math.max(core.time, actor.actor.nextActAt) + profile.ticks[move];
  if (!Number.isSafeInteger(finish)) {
    return { ok: false, reason: "command.invalidTime" };
  }
  const at = core.time;
  const alarm = Math.min(session.limit, session.alarm + (noisy ? profile.noise[move] : 0));
  if (alarm >= session.limit) {
    next = { ...next, outcome: "failed" };
  }
  actor.actor.nextActAt = finish;
  core.interaction = { ...next, alarm };
  const events: GameEvent[] = [{ type: "hackAttempted", actor: actor.id, at }];
  if (next.outcome === "success") {
    (core.flags ??= {})[hackAccessFlag(session.terminalId)] = true;
  } else if (next.outcome === "failed") {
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
    key: "dev.trace.hack.noise",
    params: { move, alarm, limit: session.limit },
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
    case "hackTurn":
    case "hackShot":
    case "hackGuess":
    case "hackUseProgram":
    case "dev.hackWin":
      return hack(actor, command, context);
  }
}
